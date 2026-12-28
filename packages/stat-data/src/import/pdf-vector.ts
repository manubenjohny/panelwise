/**
 * PDF → `VectorDrawing` importer (plus the little EPS support that is possible without a
 * PostScript interpreter).
 *
 * Diagrams drawn in Adobe Illustrator (`.ai` saved with "Create PDF Compatible File" *is* a PDF),
 * Canvas X, Inkscape, BioRender, Affinity, CorelDRAW… are imported as VECTOR: paths, live text,
 * gradients, clip groups and embedded pictures, in a y-down coordinate space whose `viewBox` is the
 * page's CropBox (or MediaBox) in PDF user units (points), origin at the top-left corner.
 *
 * Pure TypeScript: no DOM, no Node built-ins, no PDF library (`fflate` inflates Flate streams).
 *
 * Supported
 * - File structure: classic xref tables, cross-reference streams + object streams (PDF 1.5+),
 *   hybrid files, incremental updates (`/Prev` chains), recovery by scanning for `n g obj` when the
 *   xref is damaged. Objects are parsed lazily, so Illustrator's large private data is never read.
 * - Filters: Flate / LZW (+ PNG and TIFF predictors), ASCIIHex, ASCII85, RunLength; DCT (JPEG) is
 *   passed through untouched.
 * - Page tree with inherited attributes, CropBox/MediaBox, /Rotate, /UserUnit.
 * - Content streams and Form XObjects (matrix, BBox clip, transparency-group opacity), the full
 *   path / painting / clipping operator set, ExtGState (line style, alpha), colour in Device*,
 *   ICCBased, CalGray/CalRGB, Lab, Indexed, Separation/DeviceN (tint transforms evaluated, incl.
 *   sampled and PostScript-calculator functions) and Pattern spaces; axial / radial shadings →
 *   linear / radial gradients (`sh` and shading patterns).
 * - Image XObjects and inline images: JPEG kept as JPEG, everything else decoded (1–16 bit, Gray,
 *   RGB, CMYK, Indexed, Lab, Separation, /Decode) and re-encoded as PNG with /SMask, stencil /Mask,
 *   colour-key /Mask and image masks turned into alpha.
 * - Text as text (`VectorTextItem`): ToUnicode CMaps, Identity-H and embedded CMaps, /Differences
 *   with Adobe glyph names, WinAnsi / MacRoman / Standard / Symbol encodings; font family, weight
 *   and style guessed from /BaseFont and the font descriptor; runs that continue each other are
 *   merged into one item.
 *
 * Not supported (each reported once in `drawing.warnings`): glyph outlines (text is re-set in the
 * named font, not traced), soft masks, blend modes, tiling patterns and mesh / function shadings
 * (solid approximation), JPEG 2000 / CCITT / JBIG2 images (grey placeholder), text clipping,
 * encrypted files (clear error).
 */

import {
  invertMatrix2D,
  multiplyMatrix2D,
  type Matrix2D,
  type PathCommand,
  type VectorClip,
  type VectorDrawing,
  type VectorGradientStop,
  type VectorGroupItem,
  type VectorImageItem,
  type VectorItem,
  type VectorLinearGradient,
  type VectorPaint,
  type VectorPathItem,
  type VectorRadialGradient,
  type VectorStroke,
  type VectorTextItem,
  minOfAll,
  pushAll,
} from '@sigcurve/stat-core';
import { Inflate } from 'fflate';
import { inflateCapped, UnpacksTooLargeError } from '../codecs/capped-inflate.js';
import { encodeRgbaToPng } from '../export/raster.js';

// ---------------------------------------------------------------------------------------------
// Public types & errors
// ---------------------------------------------------------------------------------------------

export interface ImportedVector {
  drawing: VectorDrawing;
  pageCount: number;
}

export interface PdfVectorImportOptions {
  /** 0-based page index. Default 0. */
  page?: number;
}

export type VectorImportErrorCode =
  | 'not-pdf'
  | 'encrypted'
  | 'corrupt'
  | 'page-out-of-range'
  | 'no-pdf-content'
  | 'eps-unsupported'
  | 'not-emf'
  | 'emf-unsupported';

/** Thrown for files that cannot be imported; `message` is written for the end user. */
export class VectorImportError extends Error {
  readonly code: VectorImportErrorCode;
  constructor(code: VectorImportErrorCode, message: string) {
    super(message);
    this.name = 'VectorImportError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------------------------
// Limits & small helpers
// ---------------------------------------------------------------------------------------------

const MAX_OPERATORS = 2_000_000;
const MAX_FORM_DEPTH = 24;
const MAX_GSTATE_DEPTH = 1000;
const MAX_IMAGE_PIXELS = 50_000_000;
const MAX_NESTING = 200;
/** Tiling patterns are drawn as real tiles up to this many tiles (else a flat colour). */
const MAX_TILES = 2000;
const MAX_TILE_BYTES = 4_000_000;
/** The most one compressed stream of a PDF may unpack to (a 50-megapixel picture at 16 bits and four inks is 400 MB). */
const MAX_STREAM_BYTES = 512 * 1024 * 1024;
/** Width used for PDF "thinnest possible" (0-width) strokes, in viewBox units (pt). */
const HAIRLINE = 0.25;

type RGB = [number, number, number];
type Box = [number, number, number, number]; // x0, y0, x1, y1

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0];
const mul = multiplyMatrix2D;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function fin(v: unknown, d = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function tf(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function matScale(m: Matrix2D): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** Uniform scale + rotation (+ optional reflection) + translation. */
function isSimilarity(m: Matrix2D): boolean {
  const s = matScale(m);
  if (!(s > 1e-12)) return false;
  const eps = 1e-6 * s;
  return (
    (Math.abs(m[0] - m[3]) < eps && Math.abs(m[1] + m[2]) < eps) ||
    (Math.abs(m[0] + m[3]) < eps && Math.abs(m[1] - m[2]) < eps)
  );
}

function sameMatrix(a: Matrix2D, b: Matrix2D, eps = 1e-9): boolean {
  for (let i = 0; i < 6; i++) if (Math.abs(a[i] - b[i]) > eps * (1 + Math.abs(a[i]))) return false;
  return true;
}

function latin1(b: Uint8Array, start = 0, end = b.length): string {
  let s = '';
  for (let i = start; i < end; i += 8192) {
    s += String.fromCharCode(...b.subarray(i, Math.min(end, i + 8192)));
  }
  return s;
}

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function indexOfBytes(buf: Uint8Array, pat: Uint8Array, from = 0, to = buf.length): number {
  const last = to - pat.length;
  const first = pat[0];
  for (let i = buf.indexOf(first, from); i !== -1 && i <= last; i = buf.indexOf(first, i + 1)) {
    let k = 1;
    while (k < pat.length && buf[i + k] === pat[k]) k++;
    if (k === pat.length) return i;
  }
  return -1;
}

function lastIndexOfBytes(buf: Uint8Array, pat: Uint8Array, from = buf.length - pat.length, min = 0): number {
  for (let i = Math.min(from, buf.length - pat.length); i >= min; i--) {
    if (buf[i] !== pat[0]) continue;
    let k = 1;
    while (k < pat.length && buf[i + k] === pat[k]) k++;
    if (k === pat.length) return i;
  }
  return -1;
}

function matchAt(buf: Uint8Array, pos: number, s: string): boolean {
  if (pos < 0 || pos + s.length > buf.length) return false;
  for (let i = 0; i < s.length; i++) if (buf[pos + i] !== s.charCodeAt(i)) return false;
  return true;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const c of chunks) n += c.length;
  const out = new Uint8Array(n);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk = '';
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const a = bytes[i];
    const b = i + 1 < n ? bytes[i + 1] : 0;
    const c = i + 2 < n ? bytes[i + 2] : 0;
    chunk +=
      B64[a >> 2] +
      B64[((a & 3) << 4) | (b >> 4)] +
      (i + 1 < n ? B64[((b & 15) << 2) | (c >> 6)] : '=') +
      (i + 2 < n ? B64[c & 63] : '=');
    if (chunk.length >= 32768) {
      parts.push(chunk);
      chunk = '';
    }
  }
  parts.push(chunk);
  return parts.join('');
}

function utf16be(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
  if (b.length % 2 === 1) s += String.fromCharCode(b[b.length - 1]);
  return s;
}

function utf8(b: Uint8Array): string {
  try {
    return new TextDecoder('utf-8').decode(b);
  } catch {
    return latin1(b);
  }
}

function beInt(b: Uint8Array, start = 0, len = b.length - start): number {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + (b[start + i] ?? 0);
  return v;
}

function hexVal(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

function rgbHex(rgb: RGB): string {
  let s = '#';
  for (const v of rgb) {
    const n = Math.round(clamp(Number.isFinite(v) ? v : 0, 0, 1) * 255);
    s += n.toString(16).padStart(2, '0');
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// PDF objects, lexer and parser
// ---------------------------------------------------------------------------------------------

class PdfName {
  constructor(readonly name: string) {}
}

class PdfRef {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}

class PdfString {
  constructor(readonly bytes: Uint8Array) {}
}

class PdfDict {
  readonly map = new Map<string, PdfObj>();
  get(key: string): PdfObj | undefined {
    return this.map.get(key);
  }
  has(key: string): boolean {
    return this.map.has(key);
  }
}

class PdfStream {
  constructor(
    readonly dict: PdfDict,
    readonly raw: Uint8Array,
  ) {}
}

/** Keyword / operator token (never stored inside objects). */
class PdfCmd {
  constructor(readonly cmd: string) {}
}

type PdfObj = null | boolean | number | PdfName | PdfString | PdfRef | PdfDict | PdfStream | PdfObj[];
type Token = PdfObj | PdfCmd;

const T_EOF = new PdfCmd('\u0000EOF');
const T_ARR_OPEN = new PdfCmd('[');
const T_ARR_CLOSE = new PdfCmd(']');
const T_DICT_OPEN = new PdfCmd('<<');
const T_DICT_CLOSE = new PdfCmd('>>');
const T_BRACE_OPEN = new PdfCmd('{');
const T_BRACE_CLOSE = new PdfCmd('}');

const CHAR_WS = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) CHAR_WS[c] = 1;
const CHAR_DELIM = new Uint8Array(256);
for (const ch of '()<>[]{}/%') CHAR_DELIM[ch.charCodeAt(0)] = 1;

function isRegular(c: number): boolean {
  return CHAR_WS[c] === 0 && CHAR_DELIM[c] === 0;
}

function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

class Lexer {
  pos: number;
  /** Start offset of the token most recently returned by `next()`. */
  tokenStart = 0;
  constructor(
    readonly buf: Uint8Array,
    pos = 0,
    readonly end = buf.length,
  ) {
    this.pos = pos;
  }

  skipWs(): void {
    const b = this.buf;
    const end = this.end;
    let p = this.pos;
    while (p < end) {
      const c = b[p];
      if (CHAR_WS[c]) p++;
      else if (c === 0x25) {
        while (p < end && b[p] !== 10 && b[p] !== 13) p++;
      } else break;
    }
    this.pos = p;
  }

  next(): Token {
    this.skipWs();
    const b = this.buf;
    const p = this.pos;
    this.tokenStart = p;
    if (p >= this.end) return T_EOF;
    const c = b[p];
    switch (c) {
      case 0x5b:
        this.pos++;
        return T_ARR_OPEN;
      case 0x5d:
        this.pos++;
        return T_ARR_CLOSE;
      case 0x7b:
        this.pos++;
        return T_BRACE_OPEN;
      case 0x7d:
        this.pos++;
        return T_BRACE_CLOSE;
      case 0x28:
        return this.readLiteral();
      case 0x2f:
        return this.readName();
      case 0x3c:
        if (b[p + 1] === 0x3c) {
          this.pos += 2;
          return T_DICT_OPEN;
        }
        return this.readHex();
      case 0x3e:
        if (b[p + 1] === 0x3e) {
          this.pos += 2;
          return T_DICT_CLOSE;
        }
        this.pos++;
        return new PdfCmd('>');
      case 0x29:
        this.pos++;
        return new PdfCmd(')');
      default:
        break;
    }
    if (isDigit(c) || c === 0x2b || c === 0x2d || c === 0x2e) return this.readNumber();
    let q = p;
    while (q < this.end && isRegular(b[q])) q++;
    if (q === p) {
      this.pos++;
      return new PdfCmd(String.fromCharCode(c));
    }
    const word = latin1(b, p, q);
    this.pos = q;
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null') return null;
    return new PdfCmd(word);
  }

  private readNumber(): number {
    const b = this.buf;
    const end = this.end;
    let p = this.pos;
    let neg = false;
    let c = b[p];
    if (c === 0x2d || c === 0x2b) {
      neg = c === 0x2d;
      p++;
      while (p < end && (b[p] === 0x2d || b[p] === 0x2b)) p++;
    }
    let val = 0;
    let digits = 0;
    while (p < end && isDigit((c = b[p]))) {
      val = val * 10 + (c - 0x30);
      p++;
      digits++;
    }
    if (p < end && b[p] === 0x2e) {
      p++;
      let frac = 0;
      let scale = 1;
      while (p < end && isDigit((c = b[p]))) {
        if (scale < 1e17) {
          frac = frac * 10 + (c - 0x30);
          scale *= 10;
        }
        p++;
        digits++;
      }
      val += frac / scale;
    }
    if (digits > 0 && p < end && (b[p] === 0x65 || b[p] === 0x45)) {
      let q = p + 1;
      let eneg = false;
      if (b[q] === 0x2d || b[q] === 0x2b) {
        eneg = b[q] === 0x2d;
        q++;
      }
      if (q < end && isDigit(b[q])) {
        let e = 0;
        while (q < end && isDigit(b[q])) e = e * 10 + (b[q++] - 0x30);
        val *= Math.pow(10, eneg ? -e : e);
        p = q;
      }
    }
    if (p === this.pos) p++;
    this.pos = p;
    return neg ? -val : val;
  }

  private readLiteral(): PdfString {
    const b = this.buf;
    const end = this.end;
    let p = this.pos + 1;
    let depth = 1;
    let out = new Uint8Array(64);
    let n = 0;
    const push = (v: number): void => {
      if (n === out.length) {
        const grown = new Uint8Array(out.length * 2);
        grown.set(out);
        out = grown;
      }
      out[n++] = v;
    };
    while (p < end) {
      let c = b[p++];
      if (c === 0x5c) {
        if (p >= end) break;
        c = b[p++];
        switch (c) {
          case 0x6e:
            push(10);
            break;
          case 0x72:
            push(13);
            break;
          case 0x74:
            push(9);
            break;
          case 0x62:
            push(8);
            break;
          case 0x66:
            push(12);
            break;
          case 0x0d:
            if (b[p] === 0x0a) p++;
            break;
          case 0x0a:
            break;
          default:
            if (c >= 0x30 && c <= 0x37) {
              let v = c - 0x30;
              for (let k = 0; k < 2 && p < end && b[p] >= 0x30 && b[p] <= 0x37; k++) v = v * 8 + (b[p++] - 0x30);
              push(v & 0xff);
            } else push(c);
        }
      } else if (c === 0x28) {
        depth++;
        push(c);
      } else if (c === 0x29) {
        if (--depth === 0) break;
        push(c);
      } else if (c === 0x0d) {
        push(0x0a);
        if (b[p] === 0x0a) p++;
      } else push(c);
    }
    this.pos = p;
    return new PdfString(out.slice(0, n));
  }

  private readHex(): PdfString {
    const b = this.buf;
    const end = this.end;
    let p = this.pos + 1;
    const out: number[] = [];
    let hi = -1;
    while (p < end) {
      const c = b[p++];
      if (c === 0x3e) break;
      const v = hexVal(c);
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else {
        out.push(hi * 16 + v);
        hi = -1;
      }
    }
    if (hi >= 0) out.push(hi * 16);
    this.pos = p;
    return new PdfString(Uint8Array.from(out));
  }

  private readName(): PdfName {
    const b = this.buf;
    const start = this.pos + 1;
    let p = start;
    while (p < this.end && isRegular(b[p])) p++;
    let raw = latin1(b, start, p);
    if (raw.includes('#')) {
      raw = raw.replace(/#([0-9a-fA-F]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
    }
    this.pos = p;
    return new PdfName(raw);
  }
}

class Parser {
  constructor(
    readonly lex: Lexer,
    readonly allowRefs: boolean,
  ) {}

  parse(depth = 0): Token {
    const tok = this.lex.next();
    if (tok === T_ARR_OPEN) return this.parseArray(depth);
    if (tok === T_DICT_OPEN) return this.parseDict(depth);
    if (this.allowRefs && typeof tok === 'number' && Number.isInteger(tok) && tok >= 0) {
      const save = this.lex.pos;
      const saveStart = this.lex.tokenStart;
      const t2 = this.lex.next();
      if (typeof t2 === 'number' && Number.isInteger(t2) && t2 >= 0) {
        const t3 = this.lex.next();
        if (t3 instanceof PdfCmd && t3.cmd === 'R') return new PdfRef(tok, t2);
      }
      this.lex.pos = save;
      this.lex.tokenStart = saveStart;
    }
    return tok;
  }

  private parseArray(depth: number): PdfObj[] {
    if (depth > MAX_NESTING) throw new VectorImportError('corrupt', 'The PDF is damaged (objects nested too deeply).');
    const arr: PdfObj[] = [];
    for (;;) {
      const t = this.parse(depth + 1);
      if (t === T_ARR_CLOSE || t === T_EOF) break;
      if (t instanceof PdfCmd) {
        if (t.cmd === 'endobj' || t.cmd === 'stream') {
          this.lex.pos = this.lex.tokenStart;
          break;
        }
        continue;
      }
      arr.push(t);
    }
    return arr;
  }

  private parseDict(depth: number): PdfDict {
    if (depth > MAX_NESTING) throw new VectorImportError('corrupt', 'The PDF is damaged (objects nested too deeply).');
    const d = new PdfDict();
    for (;;) {
      const k = this.parse(depth + 1);
      if (k === T_DICT_CLOSE || k === T_EOF) break;
      if (!(k instanceof PdfName)) {
        if (k instanceof PdfCmd && (k.cmd === 'endobj' || k.cmd === 'stream' || k.cmd === 'ID')) {
          this.lex.pos = this.lex.tokenStart;
          break;
        }
        continue;
      }
      const v = this.parse(depth + 1);
      if (v === T_DICT_CLOSE || v === T_EOF) break;
      if (v instanceof PdfCmd) {
        if (v.cmd === 'endobj' || v.cmd === 'stream' || v.cmd === 'ID') {
          this.lex.pos = this.lex.tokenStart;
          break;
        }
        continue;
      }
      d.map.set(k.name, v);
    }
    return d;
  }
}

function isName(o: unknown, name?: string): o is PdfName {
  return o instanceof PdfName && (name === undefined || o.name === name);
}

function pdfTextString(o: PdfObj | undefined): string | undefined {
  if (!(o instanceof PdfString)) return undefined;
  const b = o.bytes;
  if (b[0] === 0xfe && b[1] === 0xff) return utf16be(b.subarray(2));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return utf8(b.subarray(3));
  return latin1(b);
}

// ---------------------------------------------------------------------------------------------
// Character tables: standard encodings, Adobe glyph names, standard-14 widths
// ---------------------------------------------------------------------------------------------

type CharTable = (string | undefined)[];

function asciiTable(): CharTable {
  const t: CharTable = new Array(256).fill(undefined);
  for (let i = 0x20; i < 0x7f; i++) t[i] = String.fromCharCode(i);
  return t;
}

const WIN_ANSI_80_9F =
  '\u20AC\uFFFD\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\uFFFD\u017D\uFFFD' +
  '\uFFFD\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\uFFFD\u017E\u0178';

const MAC_ROMAN_HIGH =
  'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø' +
  '¿¡¬√ƒ≈∆«»…\u00A0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uF8FFÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';

const STANDARD_HIGH: Record<number, number> = {
  0xa1: 0xa1, 0xa2: 0xa2, 0xa3: 0xa3, 0xa4: 0x2044, 0xa5: 0xa5, 0xa6: 0x192, 0xa7: 0xa7, 0xa8: 0xa4,
  0xa9: 0x27, 0xaa: 0x201c, 0xab: 0xab, 0xac: 0x2039, 0xad: 0x203a, 0xae: 0xfb01, 0xaf: 0xfb02,
  0xb1: 0x2013, 0xb2: 0x2020, 0xb3: 0x2021, 0xb4: 0xb7, 0xb6: 0xb6, 0xb7: 0x2022, 0xb8: 0x201a,
  0xb9: 0x201e, 0xba: 0x201d, 0xbb: 0xbb, 0xbc: 0x2026, 0xbd: 0x2030, 0xbf: 0xbf, 0xc1: 0x60,
  0xc2: 0xb4, 0xc3: 0x2c6, 0xc4: 0x2dc, 0xc5: 0xaf, 0xc6: 0x2d8, 0xc7: 0x2d9, 0xc8: 0xa8,
  0xca: 0x2da, 0xcb: 0xb8, 0xcd: 0x2dd, 0xce: 0x2db, 0xcf: 0x2c7, 0xd0: 0x2014, 0xe1: 0xc6,
  0xe3: 0xaa, 0xe8: 0x141, 0xe9: 0xd8, 0xea: 0x152, 0xeb: 0xba, 0xf1: 0xe6, 0xf5: 0x131,
  0xf8: 0x142, 0xf9: 0xf8, 0xfa: 0x153, 0xfb: 0xdf,
};

/** Symbol font built-in encoding (Greek letters and maths, the part used in figures). */
const SYMBOL_ASCII =
  ' !\u2200#\u2203%&\u220B()\u2217+,\u2212./0123456789:;<=>?' +
  '\u2245\u0391\u0392\u03A7\u0394\u0395\u03A6\u0393\u0397\u0399\u03D1\u039A\u039B\u039C\u039D\u039F' +
  '\u03A0\u0398\u03A1\u03A3\u03A4\u03A5\u03C2\u03A9\u039E\u03A8\u0396[\u2234]\u22A5_\uF8E5' +
  '\u03B1\u03B2\u03C7\u03B4\u03B5\u03C6\u03B3\u03B7\u03B9\u03D5\u03BA\u03BB\u03BC\u03BD\u03BF' +
  '\u03C0\u03B8\u03C1\u03C3\u03C4\u03C5\u03D6\u03C9\u03BE\u03C8\u03B6{|}\u223C';

const SYMBOL_HIGH: Record<number, number> = {
  0xa0: 0x20ac, 0xa1: 0x3d2, 0xa2: 0x2032, 0xa3: 0x2264, 0xa4: 0x2044, 0xa5: 0x221e, 0xa6: 0x192,
  0xa7: 0x2663, 0xa8: 0x2666, 0xa9: 0x2665, 0xaa: 0x2660, 0xab: 0x2194, 0xac: 0x2190, 0xad: 0x2191,
  0xae: 0x2192, 0xaf: 0x2193, 0xb0: 0xb0, 0xb1: 0xb1, 0xb2: 0x2033, 0xb3: 0x2265, 0xb4: 0xd7,
  0xb5: 0x221d, 0xb6: 0x2202, 0xb7: 0x2022, 0xb8: 0xf7, 0xb9: 0x2260, 0xba: 0x2261, 0xbb: 0x2248,
  0xbc: 0x2026, 0xc0: 0x2135, 0xc1: 0x2111, 0xc2: 0x211c, 0xc3: 0x2118, 0xc4: 0x2297, 0xc5: 0x2295,
  0xc6: 0x2205, 0xc7: 0x2229, 0xc8: 0x222a, 0xc9: 0x2283, 0xca: 0x2287, 0xcb: 0x2284, 0xcc: 0x2282,
  0xcd: 0x2286, 0xce: 0x2208, 0xcf: 0x2209, 0xd0: 0x2220, 0xd1: 0x2207, 0xd2: 0xae, 0xd3: 0xa9,
  0xd4: 0x2122, 0xd5: 0x220f, 0xd6: 0x221a, 0xd7: 0x22c5, 0xd8: 0xac, 0xd9: 0x2227, 0xda: 0x2228,
  0xdb: 0x21d4, 0xdc: 0x21d0, 0xdd: 0x21d1, 0xde: 0x21d2, 0xdf: 0x21d3, 0xe0: 0x25ca, 0xe1: 0x2329,
  0xe5: 0x2211, 0xf1: 0x232a, 0xf2: 0x222b,
};

let tableCache: Record<string, CharTable> | null = null;

function encodingTable(name: string): CharTable {
  if (!tableCache) {
    const win = asciiTable();
    for (let i = 0; i < 32; i++) {
      const ch = WIN_ANSI_80_9F[i];
      win[0x80 + i] = ch === '\uFFFD' ? undefined : ch;
    }
    for (let i = 0xa0; i < 0x100; i++) win[i] = String.fromCharCode(i);
    win[0xad] = '-';
    const std = asciiTable();
    std[0x27] = '\u2019';
    std[0x60] = '\u2018';
    for (const [k, v] of Object.entries(STANDARD_HIGH)) std[Number(k)] = String.fromCharCode(v);
    const mac = asciiTable();
    for (let i = 0; i < 128; i++) mac[0x80 + i] = MAC_ROMAN_HIGH[i];
    const sym: CharTable = new Array(256).fill(undefined);
    for (let i = 0; i < SYMBOL_ASCII.length; i++) sym[0x20 + i] = SYMBOL_ASCII[i];
    for (const [k, v] of Object.entries(SYMBOL_HIGH)) sym[Number(k)] = String.fromCharCode(v);
    const latin: CharTable = new Array(256).fill(undefined);
    for (let i = 0x20; i < 0x100; i++) if (i < 0x7f || i >= 0xa0) latin[i] = String.fromCharCode(i);
    tableCache = {
      WinAnsiEncoding: win,
      StandardEncoding: std,
      MacRomanEncoding: mac,
      MacExpertEncoding: std,
      PDFDocEncoding: latin,
      Symbol: sym,
      Latin1: latin,
    };
  }
  return (tableCache[name] ?? tableCache.StandardEncoding).slice();
}

/** The character a code of the Symbol font stands for (0x6d is μ), if it is a known one. */
export function symbolFontChar(code: number): string | undefined {
  return encodingTable('Symbol')[code];
}

const AGL_SRC =
  'space:20 exclam:21 quotedbl:22 numbersign:23 dollar:24 percent:25 ampersand:26 quotesingle:27 ' +
  'quoteright:2019 parenleft:28 parenright:29 asterisk:2A plus:2B comma:2C hyphen:2D period:2E slash:2F ' +
  'zero:30 one:31 two:32 three:33 four:34 five:35 six:36 seven:37 eight:38 nine:39 colon:3A ' +
  'semicolon:3B less:3C equal:3D greater:3E question:3F at:40 bracketleft:5B backslash:5C ' +
  'bracketright:5D asciicircum:5E underscore:5F grave:60 quoteleft:2018 braceleft:7B bar:7C ' +
  'braceright:7D asciitilde:7E exclamdown:A1 cent:A2 sterling:A3 currency:A4 yen:A5 brokenbar:A6 ' +
  'section:A7 dieresis:A8 copyright:A9 ordfeminine:AA guillemotleft:AB guillemetleft:AB logicalnot:AC ' +
  'registered:AE macron:AF degree:B0 plusminus:B1 twosuperior:B2 threesuperior:B3 acute:B4 mu:B5 ' +
  'micro:B5 paragraph:B6 periodcentered:B7 middot:B7 cedilla:B8 onesuperior:B9 ordmasculine:BA ' +
  'guillemotright:BB guillemetright:BB onequarter:BC onehalf:BD threequarters:BE questiondown:BF AE:C6 ' +
  'Eth:D0 multiply:D7 Oslash:D8 Thorn:DE germandbls:DF ae:E6 eth:F0 divide:F7 oslash:F8 thorn:FE ' +
  'dotlessi:131 Lslash:141 lslash:142 OE:152 oe:153 florin:192 circumflex:2C6 caron:2C7 breve:2D8 ' +
  'dotaccent:2D9 ring:2DA ogonek:2DB tilde:2DC hungarumlaut:2DD endash:2013 emdash:2014 ' +
  'quotesinglbase:201A quotedblleft:201C quotedblright:201D quotedblbase:201E dagger:2020 ' +
  'daggerdbl:2021 bullet:2022 ellipsis:2026 perthousand:2030 guilsinglleft:2039 guilsinglright:203A ' +
  'fraction:2044 Euro:20AC trademark:2122 minus:2212 fi:FB01 fl:FB02 ff:FB00 ffi:FB03 ffl:FB04 ' +
  'nbspace:A0 nonbreakingspace:A0 sfthyphen:AD softhyphen:AD figuredash:2012 hyphentwo:2010 ' +
  'Alpha:391 Beta:392 Gamma:393 Delta:394 Epsilon:395 Zeta:396 Eta:397 Theta:398 Iota:399 Kappa:39A ' +
  'Lambda:39B Mu:39C Nu:39D Xi:39E Omicron:39F Pi:3A0 Rho:3A1 Sigma:3A3 Tau:3A4 Upsilon:3A5 Phi:3A6 ' +
  'Chi:3A7 Psi:3A8 Omega:3A9 alpha:3B1 beta:3B2 gamma:3B3 delta:3B4 epsilon:3B5 zeta:3B6 eta:3B7 ' +
  'theta:3B8 iota:3B9 kappa:3BA lambda:3BB nu:3BD xi:3BE omicron:3BF pi:3C0 rho:3C1 sigma1:3C2 ' +
  'sigmafinal:3C2 sigma:3C3 tau:3C4 upsilon:3C5 phi:3C6 chi:3C7 psi:3C8 omega:3C9 theta1:3D1 ' +
  'Upsilon1:3D2 phi1:3D5 omega1:3D6 epsilon1:3F5 increment:2206 Ohm:2126 afii61289:2113 ' +
  'estimated:212E aleph:2135 weierstrass:2118 Ifraktur:2111 Rfraktur:211C infinity:221E ' +
  'lessequal:2264 greaterequal:2265 notequal:2260 approxequal:2248 partialdiff:2202 summation:2211 ' +
  'product:220F radical:221A integral:222B similar:223C proportional:221D element:2208 ' +
  'notelement:2209 angle:2220 nabla:2207 gradient:2207 equivalence:2261 logicaland:2227 ' +
  'logicalor:2228 intersection:2229 union:222A therefore:2234 perpendicular:22A5 dotmath:22C5 ' +
  'prime:2032 minute:2032 second:2033 universal:2200 existential:2203 emptyset:2205 suchthat:220B ' +
  'asteriskmath:2217 congruent:2245 propersubset:2282 propersuperset:2283 reflexsubset:2286 ' +
  'reflexsuperset:2287 circleplus:2295 circlemultiply:2297 arrowleft:2190 arrowup:2191 ' +
  'arrowright:2192 arrowdown:2193 arrowboth:2194 arrowupdn:2195 arrowdblleft:21D0 arrowdblup:21D1 ' +
  'arrowdblright:21D2 arrowdbldown:21D3 arrowdblboth:21D4 lozenge:25CA circle:25CB filledbox:25A0 ' +
  'H22073:25A1 triagup:25B2 triagdn:25BC triagrt:25BA triaglf:25C4 spade:2660 club:2663 heart:2665 ' +
  'diamond:2666 female:2640 male:2642 openbullet:25E6 Scedilla:15E scedilla:15F dcroat:111 Dcroat:110 ' +
  'Idot:130 napostrophe:149 Eng:14A eng:14B kgreenlandic:138 IJ:132 ij:133 Ldot:13F ldot:140';

let aglCache: Map<string, string> | null = null;

const ACCENTS: Record<string, string> = {
  acute: '\u0301', grave: '\u0300', circumflex: '\u0302', tilde: '\u0303', dieresis: '\u0308',
  ring: '\u030A', cedilla: '\u0327', caron: '\u030C', macron: '\u0304', breve: '\u0306',
  ogonek: '\u0328', dotaccent: '\u0307', hungarumlaut: '\u030B', commaaccent: '\u0326',
};

function glyphNameToUnicode(name: string): string | undefined {
  if (!aglCache) {
    aglCache = new Map();
    for (const entry of AGL_SRC.split(' ')) {
      const i = entry.indexOf(':');
      if (i > 0) aglCache.set(entry.slice(0, i), String.fromCodePoint(parseInt(entry.slice(i + 1), 16)));
    }
  }
  const hit = aglCache.get(name);
  if (hit !== undefined) return hit;
  if (/^[A-Za-z]$/.test(name)) return name;
  let m = /^uni((?:[0-9A-Fa-f]{4})+)$/.exec(name);
  if (m) {
    let s = '';
    for (let i = 0; i < m[1].length; i += 4) s += String.fromCharCode(parseInt(m[1].slice(i, i + 4), 16));
    return s;
  }
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) {
    const cp = parseInt(m[1], 16);
    if (cp <= 0x10ffff) return String.fromCodePoint(cp);
  }
  m = /^([A-Za-z])(acute|grave|circumflex|tilde|dieresis|ring|cedilla|caron|macron|breve|ogonek|dotaccent|hungarumlaut|commaaccent)$/.exec(
    name,
  );
  if (m) return (m[1] + ACCENTS[m[2]]).normalize('NFC');
  const dot = name.indexOf('.');
  if (dot > 0) return glyphNameToUnicode(name.slice(0, dot));
  if (name.includes('_')) {
    const parts = name.split('_').map((p) => glyphNameToUnicode(p));
    if (parts.every((p) => p !== undefined)) return parts.join('');
  }
  return undefined;
}

// Advance widths (1/1000 em) of printable ASCII 0x20–0x7E for fonts used without /Widths.
const HELVETICA_W = [
  278, 278, 355, 556, 556, 889, 667, 222, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722,
  278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278,
  278, 469, 556, 222, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556,
  556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const HELVETICA_BOLD_W = [
  278, 333, 474, 556, 556, 889, 722, 278, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722,
  278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278,
  333, 584, 556, 278, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611,
  611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
const TIMES_W = [
  250, 333, 408, 500, 500, 833, 778, 333, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500, 500, 500,
  500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444, 921, 722, 667, 667, 722, 611, 556, 722, 722,
  333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278,
  333, 469, 500, 333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500, 500,
  500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
];

/** Width (1/1000 em) of `ch` in a standard-14-like font, from its PostScript name. */
function standardWidth(baseFont: string, ch: string | undefined, bold: boolean): number {
  if (/courier|mono/i.test(baseFont)) return 600;
  const table = /times|serif|roman|georgia|garamond|minion/i.test(baseFont) ? TIMES_W : bold ? HELVETICA_BOLD_W : HELVETICA_W;
  const c = ch ? ch.charCodeAt(0) : 0;
  if (c >= 0x20 && c <= 0x7e) return table[c - 0x20];
  return table === TIMES_W ? 500 : 556;
}

// ---------------------------------------------------------------------------------------------
// Document: cross-reference tables / streams, object streams, recovery
// ---------------------------------------------------------------------------------------------

interface XrefEntry {
  /** 0 free, 1 in file at `a` (generation `b`), 2 compressed in object stream `a` at index `b`. */
  type: 0 | 1 | 2;
  a: number;
  b: number;
}

interface DecodedStream {
  data: Uint8Array;
  /** Final filter was DCTDecode: `data` is a JPEG file. */
  jpeg: boolean;
  /** Name of a filter that cannot be decoded (JPX, CCITT, JBIG2, unknown). */
  unsupported: string | null;
}

type Warn = (message: string) => void;

const KW_ENDSTREAM = ascii('endstream');
const KW_STARTXREF = ascii('startxref');
const KW_TRAILER = ascii('trailer');

class PdfDocument {
  private xref = new Map<number, XrefEntry>();
  trailer = new PdfDict();
  private cache = new Map<number, PdfObj>();
  private objStms = new Map<number, Map<number, PdfObj>>();
  private resolving = new Set<number>();
  private rebuilt = false;
  private loadingXref = true;
  private decoded = new WeakMap<PdfStream, DecodedStream>();

  constructor(
    readonly bytes: Uint8Array,
    readonly headerOffset: number,
    readonly warn: Warn,
  ) {
    let ok = false;
    const sx = this.findStartXref();
    if (sx !== null) {
      try {
        ok = this.readXrefChain(sx);
      } catch {
        ok = false;
      }
    }
    this.loadingXref = false;
    if (!ok) this.rebuild();
    if (!this.trailer.has('Root')) {
      throw new VectorImportError('corrupt', 'The PDF is damaged: its document catalog could not be found.');
    }
  }

  // -- resolution helpers ------------------------------------------------------------------

  resolve(o: PdfObj | undefined): PdfObj {
    let v: PdfObj | undefined = o;
    for (let i = 0; i < 32 && v instanceof PdfRef; i++) v = this.getObj(v.num);
    return v === undefined || v instanceof PdfRef ? null : v;
  }

  dict(o: PdfObj | undefined): PdfDict | null {
    const v = this.resolve(o);
    return v instanceof PdfDict ? v : null;
  }

  dictOrStreamDict(o: PdfObj | undefined): PdfDict | null {
    const v = this.resolve(o);
    return v instanceof PdfDict ? v : v instanceof PdfStream ? v.dict : null;
  }

  arr(o: PdfObj | undefined): PdfObj[] | null {
    const v = this.resolve(o);
    return Array.isArray(v) ? v : null;
  }

  num(o: PdfObj | undefined, d = 0): number {
    return fin(this.resolve(o), d);
  }

  name(o: PdfObj | undefined): string | null {
    const v = this.resolve(o);
    return v instanceof PdfName ? v.name : null;
  }

  nums(o: PdfObj | undefined): number[] | null {
    const a = this.arr(o);
    if (!a) return null;
    return a.map((x) => fin(this.resolve(x)));
  }

  getObj(num: number): PdfObj {
    const cached = this.cache.get(num);
    if (cached !== undefined) return cached;
    if (this.resolving.has(num)) return null;
    this.resolving.add(num);
    try {
      let obj = this.loadObj(num);
      if (this.loadingXref) return obj ?? null;
      if (obj === undefined && !this.rebuilt) {
        this.rebuild();
        obj = this.loadObj(num);
      }
      const v = obj ?? null;
      this.cache.set(num, v);
      return v;
    } finally {
      this.resolving.delete(num);
    }
  }

  /** Object numbers known to the cross-reference data (used by recovery fallbacks). */
  objectNumbers(): number[] {
    return [...this.xref.keys()];
  }

  private loadObj(num: number): PdfObj | undefined {
    const e = this.xref.get(num);
    if (!e) return undefined;
    if (e.type === 0) return null;
    if (e.type === 1) {
      let o = this.parseIndirectAt(e.a, num);
      if (o === undefined && this.headerOffset > 0) o = this.parseIndirectAt(e.a + this.headerOffset, num);
      return o;
    }
    const m = this.loadObjStm(e.a);
    return m.has(num) ? m.get(num)! : undefined;
  }

  private parseIndirectAt(off: number, expectNum: number | null): PdfObj | undefined {
    if (!(off >= 0 && off < this.bytes.length)) return undefined;
    const lex = new Lexer(this.bytes, off);
    const n = lex.next();
    const g = lex.next();
    const kw = lex.next();
    if (typeof n !== 'number' || typeof g !== 'number' || !(kw instanceof PdfCmd) || kw.cmd !== 'obj') return undefined;
    if (expectNum !== null && n !== expectNum) return undefined;
    const parser = new Parser(lex, true);
    const obj = parser.parse();
    if (obj instanceof PdfCmd) return null;
    if (obj instanceof PdfDict) {
      const save = lex.pos;
      const t = lex.next();
      if (t instanceof PdfCmd && t.cmd === 'stream') return this.readStreamBody(obj, lex.pos);
      lex.pos = save;
    }
    return obj;
  }

  private readStreamBody(dict: PdfDict, pos: number): PdfStream {
    const b = this.bytes;
    let p = pos;
    while (p < b.length && (b[p] === 0x20 || b[p] === 0x09)) p++;
    if (b[p] === 0x0d) {
      p++;
      if (b[p] === 0x0a) p++;
    } else if (b[p] === 0x0a) p++;
    const start = p;
    let len = -1;
    const L = dict.get('Length');
    if (typeof L === 'number') len = L;
    else if (L instanceof PdfRef && !this.resolving.has(L.num)) {
      const r = this.getObj(L.num);
      if (typeof r === 'number') len = r;
    }
    let end = -1;
    if (len >= 0 && Number.isInteger(len) && start + len <= b.length) {
      let q = start + len;
      while (q < b.length && CHAR_WS[b[q]]) q++;
      if (matchAt(b, q, 'endstream')) end = start + len;
    }
    if (end < 0) {
      const idx = indexOfBytes(b, KW_ENDSTREAM, start);
      if (idx >= 0) {
        end = idx;
        if (end > start && b[end - 1] === 0x0a) end--;
        if (end > start && b[end - 1] === 0x0d) end--;
      } else {
        end = len >= 0 ? Math.min(b.length, start + len) : b.length;
      }
    }
    return new PdfStream(dict, b.subarray(start, end));
  }

  private loadObjStm(num: number): Map<number, PdfObj> {
    const hit = this.objStms.get(num);
    if (hit) return hit;
    const m = new Map<number, PdfObj>();
    this.objStms.set(num, m);
    const s = this.getObj(num);
    if (!(s instanceof PdfStream)) return m;
    let data: Uint8Array;
    try {
      data = this.decode(s).data;
    } catch {
      return m;
    }
    const n = this.num(s.dict.get('N'));
    const first = this.num(s.dict.get('First'));
    const lex = new Lexer(data);
    const pairs: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = lex.next();
      const o = lex.next();
      if (typeof a !== 'number' || typeof o !== 'number') break;
      pairs.push([a, o]);
    }
    for (const [objNum, off] of pairs) {
      try {
        const p = new Parser(new Lexer(data, first + off), true);
        const o = p.parse();
        if (!m.has(objNum)) m.set(objNum, o instanceof PdfCmd ? null : o);
      } catch {
        // skip damaged member
      }
    }
    return m;
  }

  // -- xref --------------------------------------------------------------------------------

  private findStartXref(): number | null {
    const b = this.bytes;
    const idx = lastIndexOfBytes(b, KW_STARTXREF, b.length - KW_STARTXREF.length, Math.max(0, b.length - 4096));
    if (idx < 0) return null;
    const lex = new Lexer(b, idx + KW_STARTXREF.length);
    const t = lex.next();
    return typeof t === 'number' && t >= 0 ? t : null;
  }

  private readXrefChain(start: number): boolean {
    const visited = new Set<number>();
    const queue: number[] = [start];
    let first = true;
    while (queue.length > 0 && visited.size < 1024) {
      const off = queue.shift()!;
      if (visited.has(off)) continue;
      visited.add(off);
      let trailer = this.readXrefSection(off);
      if (!trailer && this.headerOffset > 0) trailer = this.readXrefSection(off + this.headerOffset);
      if (!trailer) {
        if (first) return false;
        continue;
      }
      for (const [k, v] of trailer.map) if (!this.trailer.has(k)) this.trailer.map.set(k, v);
      const xs = trailer.get('XRefStm');
      if (typeof xs === 'number') {
        this.readXrefSection(xs);
      }
      const prev = trailer.get('Prev');
      if (typeof prev === 'number') queue.push(prev);
      first = false;
    }
    if (!this.trailer.has('Root')) return false;
    // Sanity check: the catalog must be reachable through the table.
    const root = this.trailer.get('Root');
    if (root instanceof PdfRef) {
      const e = this.xref.get(root.num);
      if (!e || e.type === 0) return false;
      if (e.type === 1) {
        const o = this.parseIndirectAt(e.a, root.num) ?? (this.headerOffset > 0 ? this.parseIndirectAt(e.a + this.headerOffset, root.num) : undefined);
        if (!(o instanceof PdfDict)) return false;
      }
    }
    return true;
  }

  private readXrefSection(off: number): PdfDict | null {
    if (!(off >= 0 && off < this.bytes.length)) return null;
    const lex = new Lexer(this.bytes, off);
    lex.skipWs();
    if (matchAt(this.bytes, lex.pos, 'xref')) {
      lex.pos += 4;
      return this.parseXrefTable(lex);
    }
    const obj = this.parseIndirectAt(off, null);
    if (obj instanceof PdfStream && isName(obj.dict.get('Type'), 'XRef')) {
      this.parseXrefStream(obj);
      return obj.dict;
    }
    return null;
  }

  private parseXrefTable(lex: Lexer): PdfDict | null {
    for (;;) {
      const t = lex.next();
      if (t instanceof PdfCmd && t.cmd === 'trailer') {
        const d = new Parser(lex, true).parse();
        return d instanceof PdfDict ? d : null;
      }
      if (typeof t !== 'number') return null;
      const count = lex.next();
      if (typeof count !== 'number' || count < 0) return null;
      let startNum = t;
      for (let i = 0; i < count; i++) {
        const o = lex.next();
        const g = lex.next();
        const ty = lex.next();
        if (typeof o !== 'number' || typeof g !== 'number' || !(ty instanceof PdfCmd)) return null;
        // Common writer bug: a table that starts at 1 although it lists the free object 0.
        if (i === 0 && startNum === 1 && ty.cmd === 'f' && g === 65535) startNum = 0;
        const num = startNum + i;
        if (!this.xref.has(num)) {
          this.xref.set(num, ty.cmd === 'n' && o > 0 ? { type: 1, a: o, b: g } : { type: 0, a: 0, b: 0 });
        }
      }
    }
  }

  private parseXrefStream(s: PdfStream): void {
    const W = this.nums(s.dict.get('W'));
    if (!W || W.length < 3) throw new Error('bad xref stream');
    const size = this.num(s.dict.get('Size'));
    const index = this.nums(s.dict.get('Index')) ?? [0, size];
    const data = this.decode(s).data;
    const [w0, w1, w2] = W;
    const rec = w0 + w1 + w2;
    let p = 0;
    for (let k = 0; k + 1 < index.length; k += 2) {
      const start = index[k];
      const count = index[k + 1];
      for (let i = 0; i < count; i++) {
        if (p + rec > data.length) return;
        const type = w0 ? beInt(data, p, w0) : 1;
        const f1 = beInt(data, p + w0, w1);
        const f2 = beInt(data, p + w0 + w1, w2);
        p += rec;
        const num = start + i;
        if (this.xref.has(num)) continue;
        if (type === 1) this.xref.set(num, { type: 1, a: f1, b: f2 });
        else if (type === 2) this.xref.set(num, { type: 2, a: f1, b: f2 });
        else this.xref.set(num, { type: 0, a: 0, b: 0 });
      }
    }
  }

  /** Recover objects by scanning for `n g obj` (and `trailer`) when the xref is unusable. */
  private rebuild(): void {
    if (this.rebuilt) return;
    this.rebuilt = true;
    this.warn('The PDF cross-reference table is damaged; objects were recovered by scanning the file.');
    const b = this.bytes;
    const n = b.length;
    const offsets = new Map<number, number>();
    for (let i = b.indexOf(0x6f, 0); i >= 0 && i < n - 2; i = b.indexOf(0x6f, i + 1)) {
      if (b[i + 1] !== 0x62 || b[i + 2] !== 0x6a) continue;
      if (i + 3 < n && isRegular(b[i + 3])) continue;
      let j = i - 1;
      if (j < 0 || !CHAR_WS[b[j]]) continue;
      while (j >= 0 && CHAR_WS[b[j]]) j--;
      const genEnd = j;
      while (j >= 0 && isDigit(b[j])) j--;
      if (j === genEnd || j < 0 || !CHAR_WS[b[j]]) continue;
      while (j >= 0 && CHAR_WS[b[j]]) j--;
      const numEnd = j;
      while (j >= 0 && isDigit(b[j])) j--;
      if (j === numEnd || numEnd - j > 10) continue;
      if (j >= 0 && isRegular(b[j])) continue;
      offsets.set(parseInt(latin1(b, j + 1, numEnd + 1), 10), j + 1);
    }
    const trailers: PdfDict[] = [];
    for (let i = indexOfBytes(b, KW_TRAILER); i >= 0; i = indexOfBytes(b, KW_TRAILER, i + 7)) {
      try {
        const d = new Parser(new Lexer(b, i + 7), true).parse();
        if (d instanceof PdfDict) trailers.push(d);
      } catch {
        // ignore
      }
    }
    this.xref = new Map();
    for (const [num, off] of offsets) this.xref.set(num, { type: 1, a: off, b: 0 });
    this.cache.clear();
    this.objStms.clear();
    let catalog: PdfRef | null = null;
    for (const [num, off] of offsets) {
      const head = latin1(b, off, Math.min(n, off + 1024));
      const isStm = head.includes('/ObjStm');
      const isXref = head.includes('/XRef');
      const isCat = head.includes('/Catalog');
      if (!isStm && !isXref && !isCat) continue;
      const obj = this.getObj(num);
      if (obj instanceof PdfStream && isName(obj.dict.get('Type'), 'ObjStm')) {
        for (const k of this.loadObjStm(num).keys()) if (!this.xref.has(k)) this.xref.set(k, { type: 2, a: num, b: 0 });
      } else if (obj instanceof PdfStream && isName(obj.dict.get('Type'), 'XRef') && obj.dict.has('Root')) {
        trailers.push(obj.dict);
      } else if (obj instanceof PdfDict && isName(obj.get('Type'), 'Catalog')) {
        catalog = new PdfRef(num, 0);
      }
    }
    // Catalogs inside object streams.
    if (!catalog && !trailers.some((t) => t.has('Root'))) {
      for (const [num, e] of this.xref) {
        if (e.type !== 2) continue;
        const o = this.getObj(num);
        if (o instanceof PdfDict && isName(o.get('Type'), 'Catalog')) catalog = new PdfRef(num, 0);
      }
    }
    const merged = new PdfDict();
    for (let i = trailers.length - 1; i >= 0; i--) {
      for (const [k, v] of trailers[i].map) if (!merged.has(k)) merged.map.set(k, v);
    }
    if (!merged.has('Root') && catalog) merged.map.set('Root', catalog);
    if (merged.has('Root')) {
      const root = merged.get('Root');
      if (root instanceof PdfRef && !(this.getObj(root.num) instanceof PdfDict) && catalog) merged.map.set('Root', catalog);
    }
    for (const [k, v] of this.trailer.map) if (!merged.has(k)) merged.map.set(k, v);
    this.trailer = merged;
  }

  decode(s: PdfStream): DecodedStream {
    const hit = this.decoded.get(s);
    if (hit) return hit;
    const r = decodeStreamData(this, s);
    this.decoded.set(s, r);
    return r;
  }
}

// ---------------------------------------------------------------------------------------------
// Stream filters
// ---------------------------------------------------------------------------------------------

const FILTER_ALIASES: Record<string, string> = {
  AHx: 'ASCIIHexDecode',
  A85: 'ASCII85Decode',
  LZW: 'LZWDecode',
  Fl: 'FlateDecode',
  RL: 'RunLengthDecode',
  CCF: 'CCITTFaxDecode',
  DCT: 'DCTDecode',
};

function decodeStreamData(doc: PdfDocument, stream: PdfStream): DecodedStream {
  const d = stream.dict;
  const filters = doc.resolve(d.get('Filter') ?? d.get('F'));
  const parms = doc.resolve(d.get('DecodeParms') ?? d.get('DP'));
  const names: string[] = [];
  if (filters instanceof PdfName) names.push(filters.name);
  else if (Array.isArray(filters)) {
    for (const f of filters) {
      const r = doc.resolve(f);
      if (r instanceof PdfName) names.push(r.name);
    }
  }
  const parmList: (PdfDict | null)[] = Array.isArray(parms)
    ? parms.map((p) => doc.dict(p))
    : [parms instanceof PdfDict ? parms : null];
  let data = stream.raw;
  for (let i = 0; i < names.length; i++) {
    const f = FILTER_ALIASES[names[i]] ?? names[i];
    const p = parmList[i] ?? null;
    switch (f) {
      case 'FlateDecode':
        data = applyPredictor(doc, inflateData(data, doc.warn), p);
        break;
      case 'LZWDecode':
        data = applyPredictor(doc, lzwDecode(data, p ? doc.num(p.get('EarlyChange'), 1) : 1), p);
        break;
      case 'ASCIIHexDecode':
        data = asciiHexDecode(data);
        break;
      case 'ASCII85Decode':
        data = ascii85Decode(data);
        break;
      case 'RunLengthDecode':
        data = runLengthDecode(data);
        break;
      case 'Crypt':
        break;
      case 'DCTDecode':
        return { data, jpeg: i === names.length - 1, unsupported: i === names.length - 1 ? null : 'DCTDecode' };
      case 'JPXDecode':
        return { data, jpeg: false, unsupported: 'JPEG 2000' };
      case 'CCITTFaxDecode':
        return { data, jpeg: false, unsupported: 'CCITT fax' };
      case 'JBIG2Decode':
        return { data, jpeg: false, unsupported: 'JBIG2' };
      default:
        return { data, jpeg: false, unsupported: f };
    }
  }
  return { data, jpeg: false, unsupported: null };
}

function inflateData(data: Uint8Array, warn: Warn): Uint8Array {
  if (data.length === 0) return data;
  const tooLarge = (err: unknown): boolean => {
    if (!(err instanceof UnpacksTooLargeError)) return false;
    warn('A compressed stream unpacks to more than 512 MB and was skipped.');
    return true;
  };
  try {
    return inflateCapped(data, 'zlib', MAX_STREAM_BYTES);
  } catch (err) {
    if (tooLarge(err)) return new Uint8Array(0);
    // fall through
  }
  const raw = (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0 ? data.subarray(2) : data;
  try {
    return inflateCapped(raw, 'raw', MAX_STREAM_BYTES);
  } catch (err) {
    if (tooLarge(err)) return new Uint8Array(0);
    // fall through
  }
  // Truncated / damaged stream: keep whatever inflates.
  const chunks: Uint8Array[] = [];
  try {
    const inf = new Inflate((chunk: Uint8Array) => {
      chunks.push(chunk);
    });
    inf.push(raw, true);
  } catch {
    // partial output kept
  }
  warn('A damaged compressed stream was partially recovered.');
  return concatBytes(chunks);
}

function applyPredictor(doc: PdfDocument, data: Uint8Array, p: PdfDict | null): Uint8Array {
  if (!p) return data;
  const predictor = doc.num(p.get('Predictor'), 1);
  if (predictor <= 1) return data;
  const colors = Math.max(1, doc.num(p.get('Colors'), 1));
  const bpc = Math.max(1, doc.num(p.get('BitsPerComponent'), 8));
  const columns = Math.max(1, doc.num(p.get('Columns'), 1));
  const rowBytes = Math.ceil((colors * bpc * columns) / 8);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  if (predictor === 2) {
    const out = data.slice();
    if (bpc === 8) {
      for (let r = 0; r * rowBytes < out.length; r++) {
        const base = r * rowBytes;
        for (let i = bpp; i < rowBytes && base + i < out.length; i++) out[base + i] = (out[base + i] + out[base + i - bpp]) & 0xff;
      }
    } else if (bpc === 16) {
      for (let r = 0; r * rowBytes < out.length; r++) {
        const base = r * rowBytes;
        for (let i = 2 * colors; i + 1 < rowBytes && base + i + 1 < out.length; i += 2) {
          const prev = (out[base + i - 2 * colors] << 8) | out[base + i - 2 * colors + 1];
          const cur = ((out[base + i] << 8) | out[base + i + 1]) + prev;
          out[base + i] = (cur >> 8) & 0xff;
          out[base + i + 1] = cur & 0xff;
        }
      }
    }
    return out;
  }
  // PNG predictors (10–15): each row starts with its filter type byte.
  if (data.length === 0) return data;
  // The row buffers below are sized from the file's own /Columns: a row longer than the whole
  // stream is a wrong value (a damaged or hostile file), not something to allocate.
  if (!(rowBytes <= data.length)) throw new Error('PDF stream predictor: a row is longer than the stream');
  const rows = Math.ceil(data.length / (rowBytes + 1));
  const out = new Uint8Array(rows * rowBytes);
  let prevRow = new Uint8Array(rowBytes);
  let ip = 0;
  let r = 0;
  for (; r < rows && ip < data.length; r++) {
    const ft = data[ip++];
    const row = out.subarray(r * rowBytes, (r + 1) * rowBytes);
    const n = Math.min(rowBytes, data.length - ip);
    row.set(data.subarray(ip, ip + n));
    ip += n;
    switch (ft) {
      case 1:
        for (let i = bpp; i < rowBytes; i++) row[i] = (row[i] + row[i - bpp]) & 0xff;
        break;
      case 2:
        for (let i = 0; i < rowBytes; i++) row[i] = (row[i] + prevRow[i]) & 0xff;
        break;
      case 3:
        for (let i = 0; i < rowBytes; i++) row[i] = (row[i] + (((i >= bpp ? row[i - bpp] : 0) + prevRow[i]) >> 1)) & 0xff;
        break;
      case 4:
        for (let i = 0; i < rowBytes; i++) {
          const a = i >= bpp ? row[i - bpp] : 0;
          const bb = prevRow[i];
          const c = i >= bpp ? prevRow[i - bpp] : 0;
          const pp = a + bb - c;
          const pa = Math.abs(pp - a);
          const pb = Math.abs(pp - bb);
          const pc = Math.abs(pp - c);
          row[i] = (row[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? bb : c)) & 0xff;
        }
        break;
      default:
        break;
    }
    prevRow = row;
  }
  return out.subarray(0, r * rowBytes);
}

function lzwDecode(data: Uint8Array, earlyChange: number): Uint8Array {
  const early = earlyChange === 0 ? 0 : 1;
  let out = new Uint8Array(Math.max(1024, data.length * 3));
  let n = 0;
  const write = (bytes: Uint8Array): void => {
    if (n + bytes.length > out.length) {
      const g = new Uint8Array(Math.max(out.length * 2, n + bytes.length));
      g.set(out.subarray(0, n));
      out = g;
    }
    out.set(bytes, n);
    n += bytes.length;
  };
  const dict: Uint8Array[] = [];
  for (let i = 0; i < 256; i++) dict[i] = Uint8Array.of(i);
  let next = 258;
  let codeLen = 9;
  let prev: Uint8Array | null = null;
  let bitBuf = 0;
  let bitCnt = 0;
  let p = 0;
  for (;;) {
    while (bitCnt < codeLen && p < data.length) {
      bitBuf = ((bitBuf << 8) | data[p++]) >>> 0;
      bitCnt += 8;
    }
    if (bitCnt < codeLen) break;
    const code = (bitBuf >>> (bitCnt - codeLen)) & ((1 << codeLen) - 1);
    bitCnt -= codeLen;
    bitBuf &= (1 << bitCnt) - 1;
    if (code === 256) {
      next = 258;
      codeLen = 9;
      prev = null;
      continue;
    }
    if (code === 257) break;
    let entry: Uint8Array;
    if (code < next && dict[code]) entry = dict[code];
    else if (code === next && prev) {
      entry = new Uint8Array(prev.length + 1);
      entry.set(prev);
      entry[prev.length] = prev[0];
    } else break;
    write(entry);
    if (prev && next < 4096) {
      const e = new Uint8Array(prev.length + 1);
      e.set(prev);
      e[prev.length] = entry[0];
      dict[next++] = e;
    }
    prev = entry;
    if (next + early >= 1 << codeLen && codeLen < 12) codeLen++;
  }
  return out.slice(0, n);
}

function asciiHexDecode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let hi = -1;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === 0x3e) break;
    const v = hexVal(c);
    if (v < 0) continue;
    if (hi < 0) hi = v;
    else {
      out.push(hi * 16 + v);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi * 16);
  return Uint8Array.from(out);
}

function ascii85Decode(data: Uint8Array): Uint8Array {
  // Five characters give four bytes, but each `z` stands for four zero bytes by itself.
  let zeros = 0;
  for (let k = 0; k < data.length; k++) if (data[k] === 0x7a) zeros++;
  const out = new Uint8Array(zeros * 4 + Math.ceil(((data.length - zeros) * 4) / 5) + 8);
  let n = 0;
  const group: number[] = [];
  let i = 0;
  if (data[0] === 0x3c && data[1] === 0x7e) i = 2;
  for (; i < data.length; i++) {
    const c = data[i];
    if (c === 0x7e) break;
    if (CHAR_WS[c]) continue;
    if (c === 0x7a && group.length === 0) {
      out[n++] = 0;
      out[n++] = 0;
      out[n++] = 0;
      out[n++] = 0;
      continue;
    }
    if (c < 0x21 || c > 0x75) continue;
    group.push(c - 33);
    if (group.length === 5) {
      let v = 0;
      for (const g of group) v = v * 85 + g;
      out[n++] = (v >>> 24) & 0xff;
      out[n++] = (v >>> 16) & 0xff;
      out[n++] = (v >>> 8) & 0xff;
      out[n++] = v & 0xff;
      group.length = 0;
    }
  }
  if (group.length > 1) {
    const k = group.length;
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    for (let j = 0; j < k - 1; j++) out[n++] = (v >>> (24 - 8 * j)) & 0xff;
  }
  return out.slice(0, n);
}

function runLengthDecode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < data.length) {
    const len = data[i++];
    if (len === 128) break;
    if (len < 128) {
      for (let k = 0; k <= len && i < data.length; k++) out.push(data[i++]);
    } else {
      const v = data[i++];
      for (let k = 0; k < 257 - len; k++) out.push(v);
    }
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------------------------------------
// PDF functions (types 0, 2, 3, 4)
// ---------------------------------------------------------------------------------------------

interface PdfFn {
  call(x: number[]): number[];
  /** True when piecewise linear between `breaks` (exact gradient stops can be produced). */
  linear: boolean;
  /** Interior break points (1-input functions), in the function's input domain. */
  breaks: number[];
}

type PsOp = number | string | { if: PsOp[] } | { ifelse: [PsOp[], PsOp[]] } | { block: PsOp[] };

function interp(x: number, x0: number, x1: number, y0: number, y1: number): number {
  return x1 === x0 ? y0 : y0 + ((x - x0) * (y1 - y0)) / (x1 - x0);
}

function clipRange(out: number[], range: number[] | null): number[] {
  if (!range) return out;
  for (let i = 0; i < out.length && 2 * i + 1 < range.length; i++) out[i] = clamp(out[i], range[2 * i], range[2 * i + 1]);
  return out;
}

function parseFunction(doc: PdfDocument, obj: PdfObj | undefined, cache: WeakMap<object, PdfFn | null>, depth = 0): PdfFn | null {
  const o = doc.resolve(obj);
  if (o === null || typeof o !== 'object' || depth > 8) return null;
  if (cache.has(o)) return cache.get(o) ?? null;
  cache.set(o, null);
  let fn: PdfFn | null = null;
  try {
    fn = buildFunction(doc, o, cache, depth);
  } catch {
    fn = null;
  }
  cache.set(o, fn);
  return fn;
}

function buildFunction(doc: PdfDocument, o: PdfObj, cache: WeakMap<object, PdfFn | null>, depth: number): PdfFn | null {
  if (Array.isArray(o)) {
    const fns = o.map((f) => parseFunction(doc, f, cache, depth + 1));
    if (fns.some((f) => !f)) return null;
    const list = fns as PdfFn[];
    return {
      call: (x) => list.map((f) => f.call(x)[0] ?? 0),
      linear: list.every((f) => f.linear),
      breaks: [...new Set(list.flatMap((f) => f.breaks))].sort((a, b) => a - b),
    };
  }
  const d = o instanceof PdfStream ? o.dict : o instanceof PdfDict ? o : null;
  if (!d) return null;
  const type = doc.num(d.get('FunctionType'), -1);
  const domain = doc.nums(d.get('Domain')) ?? [0, 1];
  const range = doc.nums(d.get('Range'));
  if (type === 2) {
    const c0 = doc.nums(d.get('C0')) ?? [0];
    const c1 = doc.nums(d.get('C1')) ?? [1];
    const N = doc.num(d.get('N'), 1);
    return {
      call: (x) => {
        const t = clamp(x[0] ?? 0, domain[0], domain[1]);
        const tn = N === 1 ? t : Math.pow(t, N);
        const k = Number.isFinite(tn) ? tn : 0;
        return clipRange(c0.map((v, i) => v + k * ((c1[i] ?? 0) - v)), range);
      },
      linear: N === 1,
      breaks: [],
    };
  }
  if (type === 3) {
    const subs = (doc.arr(d.get('Functions')) ?? []).map((f) => parseFunction(doc, f, cache, depth + 1));
    if (subs.length === 0 || subs.some((f) => !f)) return null;
    const fns = subs as PdfFn[];
    const bounds = doc.nums(d.get('Bounds')) ?? [];
    const encode = doc.nums(d.get('Encode')) ?? fns.flatMap(() => [0, 1]);
    const piece = (k: number): [number, number, number, number] => [
      k === 0 ? domain[0] : bounds[k - 1],
      k >= bounds.length ? domain[1] : bounds[k],
      encode[2 * k] ?? 0,
      encode[2 * k + 1] ?? 1,
    ];
    const breaks: number[] = [...bounds];
    for (let k = 0; k < fns.length; k++) {
      const [lo, hi, e0, e1] = piece(k);
      for (const b of fns[k].breaks) {
        const x = interp(b, e0, e1, lo, hi);
        if (x > lo && x < hi) breaks.push(x);
      }
    }
    return {
      call: (x) => {
        const t = clamp(x[0] ?? 0, domain[0], domain[1]);
        let k = 0;
        while (k < bounds.length && t >= bounds[k]) k++;
        k = Math.min(k, fns.length - 1);
        const [lo, hi, e0, e1] = piece(k);
        return clipRange(fns[k].call([interp(t, lo, hi, e0, e1)]), range);
      },
      linear: fns.every((f) => f.linear),
      breaks: breaks.sort((a, b) => a - b),
    };
  }
  if (type === 0 && o instanceof PdfStream) {
    const size = doc.nums(d.get('Size')) ?? [];
    const bps = doc.num(d.get('BitsPerSample'), 8);
    if (!range || size.length === 0 || size.some((s) => !(s >= 1))) return null;
    const m = size.length;
    const nOut = range.length / 2;
    const encode = doc.nums(d.get('Encode')) ?? size.flatMap((s) => [0, s - 1]);
    const decode = doc.nums(d.get('Decode')) ?? range;
    const data = doc.decode(o).data;
    const maxV = Math.pow(2, bps) - 1;
    const sample = (idx: number): number => {
      const bit = idx * bps;
      if (bps === 8) return data[idx] ?? 0;
      if (bps === 16) return ((data[idx * 2] ?? 0) << 8) | (data[idx * 2 + 1] ?? 0);
      let v = 0;
      for (let k = 0; k < bps; k++) {
        const bb = bit + k;
        v = v * 2 + (((data[bb >> 3] ?? 0) >> (7 - (bb & 7))) & 1);
      }
      return v;
    };
    const dec = (v: number, j: number): number => interp(v, 0, maxV, decode[2 * j], decode[2 * j + 1]);
    const breaks: number[] = [];
    if (m === 1 && size[0] <= 256) {
      for (let i = 1; i < size[0] - 1; i++) {
        const x = interp(i, encode[0], encode[1], domain[0], domain[1]);
        if (x > domain[0] && x < domain[1]) breaks.push(x);
      }
    }
    return {
      call: (x) => {
        if (m === 1) {
          const t = clamp(x[0] ?? 0, domain[0], domain[1]);
          const e = clamp(interp(t, domain[0], domain[1], encode[0], encode[1]), 0, size[0] - 1);
          const i0 = Math.floor(e);
          const i1 = Math.min(i0 + 1, size[0] - 1);
          const f = e - i0;
          const out: number[] = [];
          for (let j = 0; j < nOut; j++) {
            const v = sample(i0 * nOut + j) * (1 - f) + sample(i1 * nOut + j) * f;
            out.push(dec(v, j));
          }
          return clipRange(out, range);
        }
        let idx = 0;
        let stride = 1;
        for (let k = 0; k < m; k++) {
          const t = clamp(x[k] ?? 0, domain[2 * k], domain[2 * k + 1]);
          const e = clamp(interp(t, domain[2 * k], domain[2 * k + 1], encode[2 * k], encode[2 * k + 1]), 0, size[k] - 1);
          idx += Math.round(e) * stride;
          stride *= size[k];
        }
        const out: number[] = [];
        for (let j = 0; j < nOut; j++) out.push(dec(sample(idx * nOut + j), j));
        return clipRange(out, range);
      },
      linear: m === 1 && size[0] <= 256,
      breaks,
    };
  }
  if (type === 4 && o instanceof PdfStream) {
    const prog = compilePostScript(doc.decode(o).data);
    if (!prog) return null;
    const nOut = range ? range.length / 2 : 1;
    return {
      call: (x) => {
        const st: (number | boolean)[] = [];
        for (let i = 0; i < x.length; i++) {
          st.push(2 * i + 1 < domain.length ? clamp(x[i], domain[2 * i], domain[2 * i + 1]) : x[i]);
        }
        const budget = { n: 100_000 };
        execPostScript(prog, st, budget);
        const out: number[] = [];
        for (let j = 0; j < nOut; j++) {
          const v = st[st.length - nOut + j];
          out.push(typeof v === 'number' && Number.isFinite(v) ? v : v === true ? 1 : 0);
        }
        return clipRange(out, range);
      },
      linear: false,
      breaks: [],
    };
  }
  return null;
}

function compilePostScript(data: Uint8Array): PsOp[] | null {
  const lex = new Lexer(data);
  const parseBlock = (): PsOp[] | null => {
    const out: PsOp[] = [];
    for (;;) {
      const t = lex.next();
      if (t === T_EOF) return out;
      if (t === T_BRACE_CLOSE) return out;
      if (t === T_BRACE_OPEN) {
        const b = parseBlock();
        if (!b) return null;
        out.push({ block: b });
        continue;
      }
      if (typeof t === 'number') {
        out.push(t);
        continue;
      }
      if (typeof t === 'boolean') {
        out.push(t ? 'true' : 'false');
        continue;
      }
      if (t instanceof PdfCmd) {
        if (t.cmd === 'if') {
          const b = out.pop();
          if (!b || typeof b !== 'object' || !('block' in b)) return null;
          out.push({ if: b.block });
        } else if (t.cmd === 'ifelse') {
          const b2 = out.pop();
          const b1 = out.pop();
          if (!b1 || !b2 || typeof b1 !== 'object' || typeof b2 !== 'object' || !('block' in b1) || !('block' in b2)) return null;
          out.push({ ifelse: [b1.block, b2.block] });
        } else out.push(t.cmd);
      }
    }
  };
  lex.skipWs();
  if (lex.buf[lex.pos] === 0x7b) lex.pos++;
  return parseBlock();
}

function execPostScript(prog: PsOp[], st: (number | boolean)[], budget: { n: number }): void {
  const num = (): number => {
    const v = st.pop();
    return typeof v === 'number' ? v : v ? 1 : 0;
  };
  for (const op of prog) {
    if (--budget.n < 0) return;
    if (typeof op === 'number') {
      st.push(op);
      continue;
    }
    if (typeof op === 'object') {
      if ('if' in op) {
        if (st.pop()) execPostScript(op.if, st, budget);
      } else if ('ifelse' in op) {
        execPostScript(st.pop() ? op.ifelse[0] : op.ifelse[1], st, budget);
      }
      continue;
    }
    switch (op) {
      case 'true':
        st.push(true);
        break;
      case 'false':
        st.push(false);
        break;
      case 'add': {
        const b = num();
        st.push(num() + b);
        break;
      }
      case 'sub': {
        const b = num();
        st.push(num() - b);
        break;
      }
      case 'mul': {
        const b = num();
        st.push(num() * b);
        break;
      }
      case 'div': {
        const b = num();
        const a = num();
        st.push(b === 0 ? 0 : a / b);
        break;
      }
      case 'idiv': {
        const b = Math.trunc(num());
        const a = Math.trunc(num());
        st.push(b === 0 ? 0 : Math.trunc(a / b));
        break;
      }
      case 'mod': {
        const b = Math.trunc(num());
        const a = Math.trunc(num());
        st.push(b === 0 ? 0 : a % b);
        break;
      }
      case 'neg':
        st.push(-num());
        break;
      case 'abs':
        st.push(Math.abs(num()));
        break;
      case 'ceiling':
        st.push(Math.ceil(num()));
        break;
      case 'floor':
        st.push(Math.floor(num()));
        break;
      case 'round':
        st.push(Math.floor(num() + 0.5));
        break;
      case 'truncate':
      case 'cvi':
        st.push(Math.trunc(num()));
        break;
      case 'cvr':
        st.push(num());
        break;
      case 'sqrt':
        st.push(Math.sqrt(Math.max(0, num())));
        break;
      case 'sin':
        st.push(Math.sin((num() * Math.PI) / 180));
        break;
      case 'cos':
        st.push(Math.cos((num() * Math.PI) / 180));
        break;
      case 'atan': {
        const den = num();
        const n = num();
        let a = (Math.atan2(n, den) * 180) / Math.PI;
        if (a < 0) a += 360;
        st.push(a);
        break;
      }
      case 'exp': {
        const e = num();
        st.push(Math.pow(num(), e));
        break;
      }
      case 'ln':
        st.push(Math.log(num()));
        break;
      case 'log':
        st.push(Math.log10(num()));
        break;
      case 'eq':
      case 'ne':
      case 'gt':
      case 'ge':
      case 'lt':
      case 'le': {
        const b = st.pop();
        const a = st.pop();
        const an = typeof a === 'number' ? a : a ? 1 : 0;
        const bn = typeof b === 'number' ? b : b ? 1 : 0;
        const r =
          op === 'eq' ? an === bn : op === 'ne' ? an !== bn : op === 'gt' ? an > bn : op === 'ge' ? an >= bn : op === 'lt' ? an < bn : an <= bn;
        st.push(r);
        break;
      }
      case 'and':
      case 'or':
      case 'xor': {
        const b = st.pop();
        const a = st.pop();
        if (typeof a === 'boolean' || typeof b === 'boolean') {
          const x = Boolean(a);
          const y = Boolean(b);
          st.push(op === 'and' ? x && y : op === 'or' ? x || y : x !== y);
        } else {
          const x = (a ?? 0) | 0;
          const y = (b ?? 0) | 0;
          st.push(op === 'and' ? x & y : op === 'or' ? x | y : x ^ y);
        }
        break;
      }
      case 'not': {
        const a = st.pop();
        st.push(typeof a === 'boolean' ? !a : ~((a ?? 0) | 0));
        break;
      }
      case 'bitshift': {
        const s = num() | 0;
        const a = num() | 0;
        st.push(s >= 0 ? a << s : a >> -s);
        break;
      }
      case 'dup':
        if (st.length) st.push(st[st.length - 1]);
        break;
      case 'exch': {
        const b = st.pop();
        const a = st.pop();
        if (a !== undefined && b !== undefined) st.push(b, a);
        break;
      }
      case 'pop':
        st.pop();
        break;
      case 'copy': {
        const n = num() | 0;
        if (n > 0 && n <= st.length) pushAll(st, st.slice(st.length - n));
        break;
      }
      case 'index': {
        const n = num() | 0;
        if (n >= 0 && n < st.length) st.push(st[st.length - 1 - n]);
        break;
      }
      case 'roll': {
        const j = num() | 0;
        const n = num() | 0;
        if (n > 0 && n <= st.length) {
          const part = st.splice(st.length - n, n);
          const k = ((j % n) + n) % n;
          pushAll(st, part.slice(n - k), part.slice(0, n - k));
        }
        break;
      }
      default:
        break;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Colour spaces
// ---------------------------------------------------------------------------------------------

type ColorSpace =
  | { kind: 'gray' }
  | { kind: 'rgb' }
  | { kind: 'cmyk' }
  | { kind: 'lab'; wp: RGB; range: number[] }
  | { kind: 'indexed'; base: ColorSpace; hival: number; lookup: Uint8Array }
  | { kind: 'separation'; n: number; alt: ColorSpace | null; fn: PdfFn | null; none: boolean; all: boolean }
  | { kind: 'pattern'; base: ColorSpace | null };

const CS_GRAY: ColorSpace = { kind: 'gray' };
const CS_RGB: ColorSpace = { kind: 'rgb' };
const CS_CMYK: ColorSpace = { kind: 'cmyk' };

function csComponents(cs: ColorSpace): number {
  switch (cs.kind) {
    case 'gray':
    case 'indexed':
      return 1;
    case 'rgb':
    case 'lab':
      return 3;
    case 'cmyk':
      return 4;
    case 'separation':
      return cs.n;
    case 'pattern':
      return cs.base ? csComponents(cs.base) : 0;
  }
}

function csDefault(cs: ColorSpace): number[] {
  switch (cs.kind) {
    case 'cmyk':
      return [0, 0, 0, 1];
    case 'separation':
      return new Array(cs.n).fill(1);
    case 'lab':
      return [0, 0, 0];
    default:
      return new Array(csComponents(cs)).fill(0);
  }
}

function cmykToRgb(c: number, m: number, y: number, k: number): RGB {
  return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
}

function labToRgb(L: number, a: number, b: number, wp: RGB): RGB {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const g = (t: number): number => (t > 6 / 29 ? t * t * t : 3 * (6 / 29) * (6 / 29) * (t - 4 / 29));
  // Relative to the file's white point, re-expressed for D50.
  const X = g(fx) * 0.9642;
  const Y = g(fy);
  const Z = g(fz) * 0.8249;
  void wp;
  const r = 3.1338561 * X - 1.6168667 * Y - 0.4906146 * Z;
  const gg = -0.9787684 * X + 1.9161415 * Y + 0.033454 * Z;
  const bb = 0.0719453 * X - 0.2289914 * Y + 1.4052427 * Z;
  const enc = (v: number): number => {
    const c = clamp(v, 0, 1);
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  };
  return [enc(r), enc(gg), enc(bb)];
}

function csToRgb(cs: ColorSpace, comps: readonly number[]): RGB {
  const c = (i: number): number => fin(comps[i]);
  switch (cs.kind) {
    case 'gray':
      return [c(0), c(0), c(0)];
    case 'rgb':
      return [c(0), c(1), c(2)];
    case 'cmyk':
      return cmykToRgb(c(0), c(1), c(2), c(3));
    case 'lab':
      return labToRgb(c(0), c(1), c(2), cs.wp);
    case 'indexed': {
      const nb = csComponents(cs.base);
      const idx = clamp(Math.round(c(0)), 0, cs.hival);
      const vals: number[] = [];
      for (let j = 0; j < nb; j++) {
        const byte = cs.lookup[idx * nb + j] ?? 0;
        if (cs.base.kind === 'lab') {
          const lo = j === 0 ? 0 : (cs.base.range[2 * (j - 1)] ?? -100);
          const hi = j === 0 ? 100 : (cs.base.range[2 * (j - 1) + 1] ?? 100);
          vals.push(lo + (byte / 255) * (hi - lo));
        } else vals.push(byte / 255);
      }
      return csToRgb(cs.base, vals);
    }
    case 'separation': {
      if (cs.all || !cs.fn || !cs.alt) {
        let t = 0;
        for (let i = 0; i < cs.n; i++) t = Math.max(t, c(i));
        return [1 - t, 1 - t, 1 - t];
      }
      const out = cs.fn.call(comps.slice(0, cs.n) as number[]);
      return csToRgb(cs.alt, out);
    }
    case 'pattern':
      return cs.base ? csToRgb(cs.base, comps) : [0.5, 0.5, 0.5];
  }
}

// ---------------------------------------------------------------------------------------------
// CMaps & fonts
// ---------------------------------------------------------------------------------------------

interface CodeRange {
  len: number;
  lo: number;
  hi: number;
}

interface CMapData {
  codespace: CodeRange[];
  uni: Map<number, string>;
  uniRanges: { lo: number; hi: number; base: Uint8Array }[];
  cid: Map<number, number>;
  cidRanges: { lo: number; hi: number; cid: number }[];
  vertical: boolean;
}

function parseCMap(data: Uint8Array): CMapData {
  const cm: CMapData = { codespace: [], uni: new Map(), uniRanges: [], cid: new Map(), cidRanges: [], vertical: false };
  const lex = new Lexer(data);
  const p = new Parser(lex, false);
  let prevName: string | null = null;
  const isEnd = (t: Token, kw: string): boolean => t === T_EOF || (t instanceof PdfCmd && t.cmd === kw);
  const str = (t: Token): Uint8Array | null => (t instanceof PdfString ? t.bytes : null);
  for (let guard = 0; guard < 5_000_000; guard++) {
    const t = p.parse();
    if (t === T_EOF) break;
    if (t instanceof PdfName) {
      prevName = t.name;
      continue;
    }
    if (typeof t === 'number') {
      if (prevName === 'WMode' && t === 1) cm.vertical = true;
      prevName = null;
      continue;
    }
    prevName = null;
    if (!(t instanceof PdfCmd)) continue;
    if (t.cmd === 'begincodespacerange') {
      for (;;) {
        const a = p.parse();
        if (isEnd(a, 'endcodespacerange')) break;
        const b = p.parse();
        const ab = str(a);
        const bb = str(b);
        if (ab && bb && ab.length > 0) cm.codespace.push({ len: ab.length, lo: beInt(ab), hi: beInt(bb) });
      }
    } else if (t.cmd === 'beginbfchar') {
      for (;;) {
        const a = p.parse();
        if (isEnd(a, 'endbfchar')) break;
        const b = p.parse();
        const ab = str(a);
        if (!ab) continue;
        if (b instanceof PdfString) cm.uni.set(beInt(ab), utf16be(b.bytes));
        else if (b instanceof PdfName) {
          const u = glyphNameToUnicode(b.name);
          if (u) cm.uni.set(beInt(ab), u);
        }
      }
    } else if (t.cmd === 'beginbfrange') {
      for (;;) {
        const a = p.parse();
        if (isEnd(a, 'endbfrange')) break;
        const b = p.parse();
        const c = p.parse();
        const ab = str(a);
        const bb = str(b);
        if (!ab || !bb) continue;
        const lo = beInt(ab);
        const hi = beInt(bb);
        if (hi < lo) continue;
        if (c instanceof PdfString) {
          if (hi - lo < 256) {
            for (let code = lo; code <= hi; code++) cm.uni.set(code, utf16be(incrementUtf16(c.bytes, code - lo)));
          } else cm.uniRanges.push({ lo, hi, base: c.bytes });
        } else if (Array.isArray(c)) {
          for (let i = 0; i < c.length && lo + i <= hi; i++) {
            const e = c[i];
            if (e instanceof PdfString) cm.uni.set(lo + i, utf16be(e.bytes));
          }
        }
      }
    } else if (t.cmd === 'begincidchar') {
      for (;;) {
        const a = p.parse();
        if (isEnd(a, 'endcidchar')) break;
        const b = p.parse();
        const ab = str(a);
        if (ab && typeof b === 'number') cm.cid.set(beInt(ab), b);
      }
    } else if (t.cmd === 'begincidrange') {
      for (;;) {
        const a = p.parse();
        if (isEnd(a, 'endcidrange')) break;
        const b = p.parse();
        const c = p.parse();
        const ab = str(a);
        const bb = str(b);
        if (ab && bb && typeof c === 'number') cm.cidRanges.push({ lo: beInt(ab), hi: beInt(bb), cid: c });
      }
    }
  }
  return cm;
}

function incrementUtf16(base: Uint8Array, k: number): Uint8Array {
  const out = base.slice();
  if (out.length >= 2) {
    const v = ((out[out.length - 2] << 8) | out[out.length - 1]) + k;
    out[out.length - 2] = (v >> 8) & 0xff;
    out[out.length - 1] = v & 0xff;
  } else if (out.length === 1) out[0] = (out[0] + k) & 0xff;
  return out;
}

function cmapUnicode(cm: CMapData, code: number): string | undefined {
  const hit = cm.uni.get(code);
  if (hit !== undefined) return hit;
  for (const r of cm.uniRanges) if (code >= r.lo && code <= r.hi) return utf16be(incrementUtf16(r.base, code - r.lo));
  return undefined;
}

function cmapCid(cm: CMapData, code: number): number | undefined {
  const hit = cm.cid.get(code);
  if (hit !== undefined) return hit;
  for (const r of cm.cidRanges) if (code >= r.lo && code <= r.hi) return r.cid + (code - r.lo);
  return undefined;
}

interface Glyph {
  uni: string;
  /** Horizontal advance in text space units for a font size of 1. */
  width: number;
  /** Single-byte code 32: word spacing applies. */
  space: boolean;
}

interface FontInfo {
  baseFont: string;
  family?: string;
  bold: boolean;
  italic: boolean;
  type3: boolean;
  vertical: boolean;
  /** Em size relative to the Tf size (≠ 1 only for Type 3 fonts with unusual FontMatrix). */
  emScale: number;
  decode(bytes: Uint8Array): Glyph[];
  /** Set when some codes had no Unicode mapping. */
  unmapped: boolean;
}

const SUBSET_PREFIX = /^[A-Z]{6}\+/;

function guessFontStyle(
  baseFont: string,
  fd: PdfDict | null,
  doc: PdfDocument,
): { family?: string; bold: boolean; italic: boolean } {
  const clean = baseFont.replace(SUBSET_PREFIX, '');
  let fam = clean;
  let style = '';
  const m = /^(.*?)[-,](.*)$/.exec(clean);
  if (m && m[1]) {
    fam = m[1];
    style = m[2];
  } else {
    const s = /^(.+?)((?:Semi|Demi|Extra|Ultra)?(?:Bold|Black|Heavy|Light|Medium|Regular)?(?:Italic|Oblique)?)(PSMT|PS|MT)?$/.exec(clean);
    if (s && s[2]) {
      fam = s[1];
      style = s[2];
    }
  }
  const famFromFd = fd ? pdfTextString(doc.resolve(fd.get('FontFamily'))) : undefined;
  const flags = fd ? doc.num(fd.get('Flags')) : 0;
  const weight = fd ? doc.num(fd.get('FontWeight')) : 0;
  const italicAngle = fd ? doc.num(fd.get('ItalicAngle')) : 0;
  const bold = /bold|black|heavy|demi|^bd|bd$/i.test(style) || weight >= 600 || (flags & 0x40000) !== 0;
  const italic =
    /italic|oblique|slanted|inclined/i.test(style) || /It(?:MT|PS)?$/.test(style) || Math.abs(italicAngle) > 0.5 || (flags & 64) !== 0;
  fam = fam.replace(/(PSMT|PS|MT)$/, '');
  const split = fam
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\bDeja Vu\b/g, 'DejaVu')
    .replace(/\bTe X\b/g, 'TeX')
    .trim();
  const family = famFromFd && famFromFd.trim() ? famFromFd.trim() : split;
  if (!family || /^(Symbol|ZapfDingbats|Dingbats)$/i.test(family)) return { bold, italic };
  return { family, bold, italic };
}

function loadFont(doc: PdfDocument, fontObj: PdfObj | undefined, warn: Warn): FontInfo {
  const d = doc.dict(fontObj);
  if (!d) return fallbackFont();
  const subtype = doc.name(d.get('Subtype')) ?? 'Type1';
  const baseFont = doc.name(d.get('BaseFont')) ?? '';
  let toUni: CMapData | null = null;
  const tu = doc.resolve(d.get('ToUnicode'));
  if (tu instanceof PdfStream) {
    try {
      toUni = parseCMap(doc.decode(tu).data);
    } catch {
      toUni = null;
    }
  }
  if (subtype === 'Type0') return loadCompositeFont(doc, d, baseFont, toUni, warn);
  return loadSimpleFont(doc, d, subtype, baseFont, toUni);
}

function fallbackFont(): FontInfo {
  const table = encodingTable('WinAnsiEncoding');
  return {
    baseFont: 'Helvetica',
    family: 'Helvetica',
    bold: false,
    italic: false,
    type3: false,
    vertical: false,
    emScale: 1,
    unmapped: false,
    decode(bytes) {
      const out: Glyph[] = [];
      for (const c of bytes) {
        const uni = table[c] ?? '';
        out.push({ uni, width: standardWidth('Helvetica', uni, false) / 1000, space: c === 32 });
      }
      return out;
    },
  };
}

function loadSimpleFont(doc: PdfDocument, d: PdfDict, subtype: string, baseFont: string, toUni: CMapData | null): FontInfo {
  const fd = doc.dict(d.get('FontDescriptor'));
  const style = guessFontStyle(baseFont, fd, doc);
  const type3 = subtype === 'Type3';
  const fontMatrix = type3 ? doc.nums(d.get('FontMatrix')) : null;
  const widthScale = type3 && fontMatrix && fontMatrix.length >= 4 ? fontMatrix[0] : 0.001;
  const emScale = type3 && fontMatrix && fontMatrix.length >= 4 ? Math.abs(fontMatrix[3]) * 1000 || 1 : 1;
  const firstChar = doc.num(d.get('FirstChar'), 0);
  const widths = doc.nums(d.get('Widths'));
  const missingWidth = fd ? doc.num(fd.get('MissingWidth'), 0) : 0;
  const flags = fd ? doc.num(fd.get('Flags')) : 0;
  const symbolic = (flags & 4) !== 0 && (flags & 32) === 0;

  // Base encoding.
  const encObj = doc.resolve(d.get('Encoding'));
  let baseName: string | null = null;
  let diffs: PdfObj[] | null = null;
  if (encObj instanceof PdfName) baseName = encObj.name;
  else if (encObj instanceof PdfDict) {
    baseName = doc.name(encObj.get('BaseEncoding'));
    diffs = doc.arr(encObj.get('Differences'));
  }
  const plain = baseFont.replace(SUBSET_PREFIX, '');
  let table: CharTable;
  if (baseName && baseName !== 'Identity') table = encodingTable(baseName);
  else if (/^Symbol/i.test(plain)) table = encodingTable('Symbol');
  else if (/Dingbats/i.test(plain)) table = encodingTable('Latin1');
  else if (symbolic && !diffs) table = encodingTable('Latin1');
  else if (subtype === 'TrueType') table = encodingTable('WinAnsiEncoding');
  else table = encodingTable('StandardEncoding');
  if (diffs) {
    let code = 0;
    for (const e of diffs) {
      const v = doc.resolve(e);
      if (typeof v === 'number') code = v;
      else if (v instanceof PdfName) {
        if (code >= 0 && code < 256) {
          const u = glyphNameToUnicode(v.name);
          if (u !== undefined) table[code] = u;
        }
        code++;
      }
    }
  }
  const info: FontInfo = {
    baseFont,
    ...style,
    type3,
    vertical: false,
    emScale,
    unmapped: false,
    decode(bytes) {
      const out: Glyph[] = [];
      for (const c of bytes) {
        let uni = toUni ? cmapUnicode(toUni, c) : undefined;
        if (uni === undefined) uni = table[c];
        if (uni === undefined) {
          if (c === 32) uni = ' ';
          else {
            uni = '\uFFFD';
            info.unmapped = true;
          }
        }
        let w: number;
        const wi = c - firstChar;
        if (widths && wi >= 0 && wi < widths.length) w = widths[wi];
        else if (widths) w = missingWidth;
        else w = standardWidth(plain, uni, style.bold);
        out.push({ uni, width: w * widthScale, space: c === 32 });
      }
      return out;
    },
  };
  return info;
}

function loadCompositeFont(doc: PdfDocument, d: PdfDict, baseFont: string, toUni: CMapData | null, warn: Warn): FontInfo {
  const descendants = doc.arr(d.get('DescendantFonts'));
  const desc = descendants && descendants.length > 0 ? doc.dict(descendants[0]) : null;
  const fd = desc ? doc.dict(desc.get('FontDescriptor')) : null;
  const style = guessFontStyle(baseFont, fd, doc);
  const encObj = doc.resolve(d.get('Encoding'));
  let encName: string | null = null;
  let encCMap: CMapData | null = null;
  if (encObj instanceof PdfName) encName = encObj.name;
  else if (encObj instanceof PdfStream) {
    try {
      encCMap = parseCMap(doc.decode(encObj).data);
    } catch {
      encCMap = null;
    }
    encName = doc.name(encObj.dict.get('CMapName'));
  }
  const identity = encName === 'Identity-H' || encName === 'Identity-V';
  const vertical = encName === 'Identity-V' || /-V$/.test(encName ?? '') || Boolean(encCMap?.vertical);
  if (vertical) warn('Vertical (top-to-bottom) text was imported as horizontal text.');
  let codespace: CodeRange[] = encCMap && encCMap.codespace.length > 0 ? encCMap.codespace : [];
  if (codespace.length === 0) {
    if (!identity && toUni && toUni.codespace.length > 0) codespace = toUni.codespace;
    else codespace = [{ len: 2, lo: 0, hi: 0xffff }];
  }
  const ucs2 = /UCS2|UTF16/.test(encName ?? '');
  const dw = desc ? doc.num(desc.get('DW'), 1000) : 1000;
  const wmap = new Map<number, number>();
  const W = desc ? doc.arr(desc.get('W')) : null;
  if (W) {
    for (let i = 0; i < W.length; ) {
      const first = doc.resolve(W[i]);
      const second = doc.resolve(W[i + 1]);
      if (typeof first !== 'number') break;
      if (Array.isArray(second)) {
        for (let k = 0; k < second.length; k++) wmap.set(first + k, fin(doc.resolve(second[k])));
        i += 2;
      } else {
        const w = doc.resolve(W[i + 2]);
        if (typeof second !== 'number' || typeof w !== 'number') break;
        for (let c = first; c <= second && c - first < 65536; c++) wmap.set(c, w);
        i += 3;
      }
    }
  }
  const minLen = Math.max(1, minOfAll(codespace.map((r) => r.len)));
  const info: FontInfo = {
    baseFont,
    ...style,
    type3: false,
    vertical,
    emScale: 1,
    unmapped: false,
    decode(bytes) {
      const out: Glyph[] = [];
      let i = 0;
      while (i < bytes.length) {
        let code = -1;
        let len = 0;
        let acc = 0;
        for (let l = 1; l <= 4 && i + l <= bytes.length; l++) {
          acc = acc * 256 + bytes[i + l - 1];
          if (codespace.some((r) => r.len === l && acc >= r.lo && acc <= r.hi)) {
            code = acc;
            len = l;
            break;
          }
        }
        if (len === 0) {
          len = Math.min(minLen, bytes.length - i);
          code = beInt(bytes, i, len);
        }
        i += len;
        const cid = encCMap ? (cmapCid(encCMap, code) ?? code) : code;
        let uni = toUni ? cmapUnicode(toUni, code) : undefined;
        if (uni === undefined && ucs2) uni = String.fromCharCode(code);
        if (uni === undefined) {
          uni = '\uFFFD';
          info.unmapped = true;
        }
        out.push({ uni, width: (wmap.get(cid) ?? dw) / 1000, space: len === 1 && code === 32 });
      }
      return out;
    },
  };
  return info;
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------

function transformCommands(cmds: readonly PathCommand[], m: Matrix2D): PathCommand[] {
  const out: PathCommand[] = new Array(cmds.length);
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i];
    switch (c.op) {
      case 'M': {
        const [x, y] = tf(m, c.x, c.y);
        out[i] = { op: 'M', x, y };
        break;
      }
      case 'L': {
        const [x, y] = tf(m, c.x, c.y);
        out[i] = { op: 'L', x, y };
        break;
      }
      case 'C': {
        const [x1, y1] = tf(m, c.x1, c.y1);
        const [x2, y2] = tf(m, c.x2, c.y2);
        const [x, y] = tf(m, c.x, c.y);
        out[i] = { op: 'C', x1, y1, x2, y2, x, y };
        break;
      }
      case 'Q': {
        const [x1, y1] = tf(m, c.x1, c.y1);
        const [x, y] = tf(m, c.x, c.y);
        out[i] = { op: 'Q', x1, y1, x, y };
        break;
      }
      default:
        out[i] = { op: 'Z' };
    }
  }
  return out;
}

function boundsOfPoints(pts: readonly (readonly [number, number])[]): Box | null {
  if (pts.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return x0 <= x1 && y0 <= y1 ? [x0, y0, x1, y1] : null;
}

/** Bounds of all points incl. control points (a superset of the true bounds). */
function commandsBounds(cmds: readonly PathCommand[]): Box | null {
  const pts: [number, number][] = [];
  for (const c of cmds) {
    if (c.op === 'M' || c.op === 'L') pts.push([c.x, c.y]);
    else if (c.op === 'C') pts.push([c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]);
    else if (c.op === 'Q') pts.push([c.x1, c.y1], [c.x, c.y]);
  }
  return boundsOfPoints(pts);
}

/** Axis-aligned rectangle described by `cmds`, or null. */
function rectOf(cmds: readonly PathCommand[]): Box | null {
  let pts: [number, number][] = [];
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i];
    if (c.op === 'M') {
      if (i !== 0) return null;
      pts.push([c.x, c.y]);
    } else if (c.op === 'L') pts.push([c.x, c.y]);
    else if (c.op === 'Z') {
      if (i !== cmds.length - 1) return null;
    } else return null;
  }
  const eps = 1e-6;
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= eps * (1 + Math.abs(a));
  if (pts.length === 5 && near(pts[4][0], pts[0][0]) && near(pts[4][1], pts[0][1])) pts = pts.slice(0, 4);
  if (pts.length !== 4) return null;
  const [p0, p1, p2, p3] = pts;
  const hFirst = near(p0[1], p1[1]) && near(p1[0], p2[0]) && near(p2[1], p3[1]) && near(p3[0], p0[0]);
  const vFirst = near(p0[0], p1[0]) && near(p1[1], p2[1]) && near(p2[0], p3[0]) && near(p3[1], p0[1]);
  if (!hFirst && !vFirst) return null;
  return boundsOfPoints(pts);
}

function boxContains(outer: Box, inner: Box, eps = 1e-6): boolean {
  return inner[0] >= outer[0] - eps && inner[1] >= outer[1] - eps && inner[2] <= outer[2] + eps && inner[3] <= outer[3] + eps;
}

function intersectBox(a: Box, b: Box): Box | null {
  const r: Box = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  return r[2] - r[0] > 1e-9 && r[3] - r[1] > 1e-9 ? r : null;
}

function unionBox(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

function boxCorners(b: Box): [number, number][] {
  return [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[2], b[3]],
    [b[0], b[3]],
  ];
}

function polygonCommands(pts: readonly (readonly [number, number])[]): PathCommand[] {
  const out: PathCommand[] = [];
  pts.forEach(([x, y], i) => out.push(i === 0 ? { op: 'M', x, y } : { op: 'L', x, y }));
  out.push({ op: 'Z' });
  return out;
}

function rectCommands(b: Box): PathCommand[] {
  return polygonCommands(boxCorners(b));
}

function circleCommands(cx: number, cy: number, r: number): PathCommand[] {
  const k = r * 0.5522847498;
  return [
    { op: 'M', x: cx + r, y: cy },
    { op: 'C', x1: cx + r, y1: cy + k, x2: cx + k, y2: cy + r, x: cx, y: cy + r },
    { op: 'C', x1: cx - k, y1: cy + r, x2: cx - r, y2: cy + k, x: cx - r, y: cy },
    { op: 'C', x1: cx - r, y1: cy - k, x2: cx - k, y2: cy - r, x: cx, y: cy - r },
    { op: 'C', x1: cx + k, y1: cy - r, x2: cx + r, y2: cy - k, x: cx + r, y: cy },
    { op: 'Z' },
  ];
}

function matrixFrom(nums: number[] | null): Matrix2D | null {
  if (!nums || nums.length < 6 || !nums.slice(0, 6).every(Number.isFinite)) return null;
  return [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
}

/** Position an image whose unit square (y-down) maps through `m`. */
function placeImage(item: VectorImageItem, m: Matrix2D): void {
  if (Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && m[0] > 0 && m[3] > 0) {
    item.x = m[4];
    item.y = m[5];
    item.width = m[0];
    item.height = m[3];
  } else {
    item.x = 0;
    item.y = 0;
    item.width = 1;
    item.height = 1;
    item.transform = m;
  }
}

// ---------------------------------------------------------------------------------------------
// Gradients
// ---------------------------------------------------------------------------------------------

function sampleStops(fn: PdfFn | null, cs: ColorSpace, t0: number, t1: number): VectorGradientStop[] {
  if (!fn) {
    return [
      { offset: 0, color: '#000000' },
      { offset: 1, color: '#000000' },
    ];
  }
  const span = t1 - t0;
  const rgbAt = (u: number): RGB => csToRgb(cs, fn.call([t0 + u * span]));
  const interior =
    span === 0
      ? []
      : fn.breaks.map((b) => (b - t0) / span).filter((u) => u > 1e-9 && u < 1 - 1e-9);
  const us = new Set<number>([0, 1, ...interior]);
  if (!fn.linear) for (let i = 1; i < 16; i++) us.add(i / 16);
  const sorted = [...us].sort((a, b) => a - b);
  const stops: VectorGradientStop[] = [];
  for (const u of sorted) {
    if (interior.includes(u)) {
      // A discontinuity (hard colour edge) becomes two stops at the same offset.
      const left = rgbAt(u - 1e-7);
      const right = rgbAt(u + 1e-7);
      if (left.some((v, k) => Math.abs(v - right[k]) > 1.5 / 255)) {
        stops.push({ offset: u, color: rgbHex(left) }, { offset: u, color: rgbHex(right) });
        continue;
      }
    }
    stops.push({ offset: u, color: rgbHex(rgbAt(u)) });
  }
  return simplifyStops(stops);
}

function hexToRgbArr(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function simplifyStops(stops: VectorGradientStop[]): VectorGradientStop[] {
  if (stops.length <= 2) return stops;
  const out: VectorGradientStop[] = [stops[0]];
  for (let i = 1; i < stops.length - 1; i++) {
    const a = out[out.length - 1];
    const b = stops[i];
    const c = stops[i + 1];
    if (b.offset > a.offset && c.offset > b.offset) {
      const f = (b.offset - a.offset) / (c.offset - a.offset);
      const ca = hexToRgbArr(a.color);
      const cb = hexToRgbArr(b.color);
      const cc = hexToRgbArr(c.color);
      const oa = a.opacity ?? 1;
      const sameAlpha = Math.abs(oa + f * ((c.opacity ?? 1) - oa) - (b.opacity ?? 1)) <= 0.005;
      if (sameAlpha && ca.every((v, k) => Math.abs(v + f * (cc[k] - v) - cb[k]) <= 1.5)) continue;
    }
    out.push(b);
  }
  out.push(stops[stops.length - 1]);
  return out;
}

function buildGradient(type: number, coords: number[], stops: VectorGradientStop[], m: Matrix2D): VectorPaint | null {
  if (stops.length === 0) return null;
  const sim = isSimilarity(m);
  if (type === 2) {
    let [x1, y1, x2, y2] = coords;
    if (x1 === x2 && y1 === y2) return { type: 'solid', color: stops[stops.length - 1].color };
    if (sim) {
      [x1, y1] = tf(m, x1, y1);
      [x2, y2] = tf(m, x2, y2);
      return { type: 'linear', x1, y1, x2, y2, stops };
    }
    // An affine image of a linear gradient is again a linear gradient (its iso-lines stay
    // parallel), so bake it: t(q) = g·(q − m·p1) with g = m⁻ᵀ·(p2 − p1)/|p2 − p1|².
    const det = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(det) > 1e-12) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const d2 = dx * dx + dy * dy;
      const gx = (m[3] * dx - m[1] * dy) / det / d2;
      const gy = (-m[2] * dx + m[0] * dy) / det / d2;
      const g2 = gx * gx + gy * gy;
      if (g2 > 0 && Number.isFinite(g2)) {
        const [px, py] = tf(m, x1, y1);
        return { type: 'linear', x1: px, y1: py, x2: px + gx / g2, y2: py + gy / g2, stops };
      }
    }
    return { type: 'linear', x1, y1, x2, y2, stops, transform: m };
  }
  const [x0, y0, r0, xe, ye, re] = coords;
  let cx: number;
  let cy: number;
  let r: number;
  let fx: number;
  let fy: number;
  let st: VectorGradientStop[];
  if (re >= r0) {
    cx = xe;
    cy = ye;
    r = re;
    fx = x0;
    fy = y0;
    st = stops.map((s) => ({ ...s, offset: re > 0 ? (r0 + s.offset * (re - r0)) / re : s.offset }));
  } else {
    cx = x0;
    cy = y0;
    r = r0;
    fx = xe;
    fy = ye;
    st = stops.map((s) => ({ ...s, offset: (r0 + s.offset * (re - r0)) / r0 })).reverse();
  }
  if (!(r > 0)) return { type: 'solid', color: stops[stops.length - 1].color };
  let transform: Matrix2D | undefined;
  if (sim) {
    [cx, cy] = tf(m, cx, cy);
    [fx, fy] = tf(m, fx, fy);
    r *= matScale(m);
  } else transform = m;
  const g: VectorPaint = { type: 'radial', cx, cy, r, stops: st };
  if (Math.abs(fx - cx) > 1e-9 || Math.abs(fy - cy) > 1e-9) {
    g.fx = fx;
    g.fy = fy;
  }
  if (transform) g.transform = transform;
  return g;
}

// ---------------------------------------------------------------------------------------------
// Content-stream interpreter
// ---------------------------------------------------------------------------------------------

type PaintSpec =
  | { kind: 'rgb'; rgb: RGB }
  | { kind: 'none' }
  | { kind: 'pattern'; pattern: PdfObj; base: RGB | null; patBase: Matrix2D };

/** Same rendered face (different subsets of one font are common, e.g. matplotlib, Word). */
function sameFace(a: FontInfo | null, b: FontInfo | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.family === undefined) return false;
  return a.family === b.family && a.bold === b.bold && a.italic === b.italic && a.emScale === b.emScale;
}

function samePaint(a: PaintSpec, b: PaintSpec): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'rgb' && b.kind === 'rgb') return a.rgb[0] === b.rgb[0] && a.rgb[1] === b.rgb[1] && a.rgb[2] === b.rgb[2];
  if (a.kind === 'pattern' && b.kind === 'pattern') return a.pattern === b.pattern && sameMatrix(a.patBase, b.patBase);
  return true;
}

interface GState {
  /** Current user space → viewBox space. */
  ctm: Matrix2D;
  fillCs: ColorSpace;
  strokeCs: ColorSpace;
  fill: PaintSpec;
  stroke: PaintSpec;
  lineWidth: number;
  lineCap: number;
  lineJoin: number;
  miterLimit: number;
  dash: number[];
  dashPhase: number;
  fillAlpha: number;
  strokeAlpha: number;
  /** Soft mask reduced to an opacity factor and/or an opacity ramp. */
  softMask: SoftMask | null;
  /** Clip groups opened for the current soft mask (so `/SMask /None` can close them). */
  maskState: MaskState | null;
  font: FontInfo | null;
  fontSize: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
  renderMode: number;
  clipKey: string;
  /** Bounds of the current clip region in viewBox space. */
  clipBounds: Box;
  /** All clips so far were axis-aligned rectangles (so the region equals `clipBounds`). */
  clipIsRect: boolean;
  clippedOut: boolean;
  /** Output groups opened at this q-level (closed by the matching Q). */
  openGroups: number;
}

interface TextRun {
  text: string;
  tm: Matrix2D;
  endTm: Matrix2D;
  ctm: Matrix2D;
  font: FontInfo | null;
  fontSize: number;
  hScale: number;
  rise: number;
  paint: PaintSpec;
  alpha: number;
  container: VectorItem[];
}

type GradientPaint = VectorLinearGradient | VectorRadialGradient;

/**
 * A soft mask (Illustrator opacity mask, Inkscape/cairo gradient with stop opacity) in the form
 * the vector model can express: a constant opacity, optionally an opacity ramp along a gradient
 * (viewBox space; only the stop opacities matter), plus the mask shape as clips.
 */
interface SoftMask {
  alpha: number;
  ramp: GradientPaint | null;
}

interface MaskState {
  level: number;
  groupsBefore: number;
  groupsAfter: number;
  clipKey: string;
  clipBounds: Box;
  clipIsRect: boolean;
  clippedOut: boolean;
}

function hexRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1, 7), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function luminance(c: RGB): number {
  return clamp(0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2], 0, 1);
}

/** Luminance of an 8-bit `#rrggbb` colour, snapped back to the 0.01 grid it most likely came from. */
function hexLuminance(hex: string): number {
  const l = luminance(hexRgb(hex));
  const r = Math.round(l * 100) / 100;
  return Math.abs(l - r) <= 0.002 ? r : l;
}

/** Colour and opacity of a stop list at `u` (linear interpolation, clamped ends). */
function stopsAt(stops: readonly VectorGradientStop[], u: number): { rgb: RGB; a: number } {
  const at = (s: VectorGradientStop) => ({ rgb: hexRgb(s.color), a: s.opacity ?? 1 });
  if (u <= stops[0].offset) return at(stops[0]);
  for (let i = 1; i < stops.length; i++) {
    const s1 = stops[i];
    if (u <= s1.offset) {
      const s0 = stops[i - 1];
      const t = s1.offset > s0.offset ? (u - s0.offset) / (s1.offset - s0.offset) : 1;
      const c0 = at(s0);
      const c1 = at(s1);
      return {
        rgb: [0, 1, 2].map((k) => c0.rgb[k] + t * (c1.rgb[k] - c0.rgb[k])) as unknown as RGB,
        a: c0.a + t * (c1.a - c0.a),
      };
    }
  }
  return at(stops[stops.length - 1]);
}

/** Two gradients describe the same colour field geometry (so their stops can be combined). */
function sameGradientField(a: GradientPaint, b: GradientPaint): boolean {
  if ((a.spread ?? 'pad') !== (b.spread ?? 'pad')) return false;
  if (a.transform || b.transform) {
    if (!a.transform || !b.transform || !sameMatrix(a.transform, b.transform, 1e-6)) return false;
  }
  const close = (x: number, y: number) => Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y));
  if (a.type === 'linear' && b.type === 'linear') {
    const field = (g: VectorLinearGradient): [number, number, number] => {
      const dx = g.x2 - g.x1;
      const dy = g.y2 - g.y1;
      const d2 = dx * dx + dy * dy || 1;
      return [dx / d2, dy / d2, (g.x1 * dx + g.y1 * dy) / d2];
    };
    const fa = field(a);
    const fb = field(b);
    return close(fa[0], fb[0]) && close(fa[1], fb[1]) && close(fa[2], fb[2]);
  }
  if (a.type === 'radial' && b.type === 'radial') {
    return (
      close(a.cx, b.cx) &&
      close(a.cy, b.cy) &&
      close(a.r, b.r) &&
      close(a.fx ?? a.cx, b.fx ?? b.cx) &&
      close(a.fy ?? a.cy, b.fy ?? b.cy)
    );
  }
  return false;
}

/** Colours from `colour`, opacities multiplied by the ramp's stop opacities. */
function combineStops(colour: readonly VectorGradientStop[], ramp: readonly VectorGradientStop[]): VectorGradientStop[] {
  const offsets = [...new Set([...colour.map((s) => s.offset), ...ramp.map((s) => s.offset)])].sort((x, y) => x - y);
  return simplifyStops(
    offsets.map((u) => {
      const c = stopsAt(colour, u);
      const a = c.a * stopsAt(ramp, u).a;
      const stop: VectorGradientStop = { offset: u, color: rgbHex(c.rgb) };
      if (a < 1 - 1e-6) stop.opacity = Math.max(0, a);
      return stop;
    }),
  );
}

interface StreamCtx {
  res: PdfDict | null;
  depth: number;
}

const INLINE_KEYS: Record<string, string> = {
  BPC: 'BitsPerComponent',
  CS: 'ColorSpace',
  D: 'Decode',
  DP: 'DecodeParms',
  F: 'Filter',
  H: 'Height',
  IM: 'ImageMask',
  I: 'Interpolate',
  W: 'Width',
  L: 'Length',
};

function sampleAt(data: Uint8Array, rowStart: number, idx: number, bpc: number): number {
  switch (bpc) {
    case 8:
      return data[rowStart + idx] ?? 0;
    case 16:
      return ((data[rowStart + 2 * idx] ?? 0) << 8) | (data[rowStart + 2 * idx + 1] ?? 0);
    default: {
      const bit = idx * bpc;
      const byte = data[rowStart + (bit >> 3)] ?? 0;
      return (byte >> (8 - bpc - (bit & 7))) & ((1 << bpc) - 1);
    }
  }
}

class Interpreter {
  readonly root: VectorItem[] = [];
  /** Paths painted by `sh` that fill their whole clip region (merged into the clip later). */
  readonly shadingFills = new WeakSet<VectorItem>();
  private out: VectorItem[][] = [this.root];
  private gs: GState;
  private stack: GState[] = [];
  private stackFloor = 0;
  private overflowQ = 0;
  private path: PathCommand[] = [];
  private cx = 0;
  private cy = 0;
  private sx = 0;
  private sy = 0;
  private pendingClip: 'nonzero' | 'evenodd' | null = null;
  private tm: Matrix2D = IDENTITY;
  private tlm: Matrix2D = IDENTITY;
  private pendingText: TextRun | null = null;
  private opCount = 0;
  private aborted = false;
  private streamBase: Matrix2D;
  private formStack = new Set<PdfStream>();
  private fontCache = new WeakMap<object, FontInfo>();
  private csCache = new WeakMap<object, ColorSpace>();
  private fnCache = new WeakMap<object, PdfFn | null>();
  private tilingCache = new WeakMap<object, RGB>();
  private defaultFont: FontInfo | null = null;
  /** Inside an uncoloured tiling pattern cell: colour operators are ignored. */
  private lockedColor = false;

  constructor(
    private readonly doc: PdfDocument,
    private readonly warn: Warn,
    base: Matrix2D,
    pageBox: Box,
  ) {
    this.streamBase = base;
    this.gs = {
      ctm: base,
      fillCs: CS_GRAY,
      strokeCs: CS_GRAY,
      fill: { kind: 'rgb', rgb: [0, 0, 0] },
      stroke: { kind: 'rgb', rgb: [0, 0, 0] },
      lineWidth: 1,
      lineCap: 0,
      lineJoin: 0,
      miterLimit: 10,
      dash: [],
      dashPhase: 0,
      fillAlpha: 1,
      strokeAlpha: 1,
      softMask: null,
      maskState: null,
      font: null,
      fontSize: 0,
      charSpacing: 0,
      wordSpacing: 0,
      hScale: 1,
      leading: 0,
      rise: 0,
      renderMode: 0,
      clipKey: '',
      clipBounds: pageBox,
      clipIsRect: true,
      clippedOut: false,
      openGroups: 0,
    };
  }

  runPage(content: Uint8Array, res: PdfDict | null): void {
    this.run(content, { res, depth: 0 });
    this.flushText();
  }

  // -- main loop ---------------------------------------------------------------------------

  private run(data: Uint8Array, ctx: StreamCtx): void {
    const lex = new Lexer(data);
    const parser = new Parser(lex, false);
    const ops: PdfObj[] = [];
    const savedFloor = this.stackFloor;
    const savedOverflow = this.overflowQ;
    this.stackFloor = this.stack.length;
    this.overflowQ = 0;
    try {
      for (;;) {
        if (this.aborted) break;
        let tok: Token;
        try {
          tok = parser.parse();
        } catch {
          this.warn('The page content is damaged; drawing stopped at the damaged part.');
          break;
        }
        if (tok === T_EOF) break;
        if (tok instanceof PdfCmd) {
          if (++this.opCount > MAX_OPERATORS) {
            this.aborted = true;
            this.warn('The drawing has more than 2,000,000 drawing operations; the remainder was not imported.');
            break;
          }
          if (tok.cmd === 'BI') {
            this.inlineImage(lex, ctx);
          } else {
            try {
              this.exec(tok.cmd, ops, ctx);
            } catch (e) {
              if (e instanceof VectorImportError) throw e;
              this.warn('Some malformed drawing commands were skipped.');
            }
          }
          ops.length = 0;
        } else if (ops.length < 256) ops.push(tok);
      }
    } finally {
      while (this.stack.length > this.stackFloor) this.restore();
      this.stackFloor = savedFloor;
      this.overflowQ = savedOverflow;
    }
  }

  private exec(op: string, a: PdfObj[], ctx: StreamCtx): void {
    const gs = this.gs;
    const L = a.length;
    const n = (k: number, i: number): number => fin(a[L - k + i]);
    switch (op) {
      // graphics state
      case 'q':
        this.save();
        return;
      case 'Q':
        this.restore();
        return;
      case 'cm':
        if (L >= 6) gs.ctm = mul(gs.ctm, [n(6, 0), n(6, 1), n(6, 2), n(6, 3), n(6, 4), n(6, 5)]);
        return;
      case 'w':
        gs.lineWidth = Math.abs(n(1, 0));
        return;
      case 'J':
        gs.lineCap = clamp(Math.round(n(1, 0)), 0, 2);
        return;
      case 'j':
        gs.lineJoin = clamp(Math.round(n(1, 0)), 0, 2);
        return;
      case 'M':
        gs.miterLimit = Math.max(1, n(1, 0));
        return;
      case 'd': {
        const arr = a[L - 2];
        gs.dash = Array.isArray(arr) ? arr.map((v) => Math.abs(fin(v))) : [];
        gs.dashPhase = n(1, 0);
        return;
      }
      case 'gs':
        this.extGState(a[L - 1], ctx);
        return;
      // path construction
      case 'm':
        this.moveTo(n(2, 0), n(2, 1));
        return;
      case 'l':
        this.lineTo(n(2, 0), n(2, 1));
        return;
      case 'c':
        this.curveTo(n(6, 0), n(6, 1), n(6, 2), n(6, 3), n(6, 4), n(6, 5));
        return;
      case 'v':
        this.curveTo(this.cx, this.cy, n(4, 0), n(4, 1), n(4, 2), n(4, 3));
        return;
      case 'y':
        this.curveTo(n(4, 0), n(4, 1), n(4, 2), n(4, 3), n(4, 2), n(4, 3));
        return;
      case 'h':
        this.closePath();
        return;
      case 're': {
        const x = n(4, 0);
        const y = n(4, 1);
        const w = n(4, 2);
        const h = n(4, 3);
        this.moveTo(x, y);
        this.lineTo(x + w, y);
        this.lineTo(x + w, y + h);
        this.lineTo(x, y + h);
        this.closePath();
        return;
      }
      // painting
      case 'S':
        this.paint(false, true, false);
        this.endPath();
        return;
      case 's':
        this.closePath();
        this.paint(false, true, false);
        this.endPath();
        return;
      case 'f':
      case 'F':
        this.paint(true, false, false);
        this.endPath();
        return;
      case 'f*':
        this.paint(true, false, true);
        this.endPath();
        return;
      case 'B':
        this.paint(true, true, false);
        this.endPath();
        return;
      case 'B*':
        this.paint(true, true, true);
        this.endPath();
        return;
      case 'b':
        this.closePath();
        this.paint(true, true, false);
        this.endPath();
        return;
      case 'b*':
        this.closePath();
        this.paint(true, true, true);
        this.endPath();
        return;
      case 'n':
        this.endPath();
        return;
      case 'W':
        this.pendingClip = 'nonzero';
        return;
      case 'W*':
        this.pendingClip = 'evenodd';
        return;
      // colour
      case 'g':
      case 'G':
      case 'rg':
      case 'RG':
      case 'k':
      case 'K':
      case 'cs':
      case 'CS':
      case 'sc':
      case 'scn':
      case 'SC':
      case 'SCN':
        if (this.lockedColor) return;
        this.colorOp(op, a, ctx);
        return;
      // shading & external objects
      case 'sh':
        this.shadingOp(a[L - 1], ctx);
        return;
      case 'Do':
        this.doXObject(a[L - 1], ctx);
        return;
      // text
      case 'BT':
        this.tm = IDENTITY;
        this.tlm = IDENTITY;
        return;
      case 'ET':
        this.flushText();
        return;
      case 'Tf': {
        const f = a[L - 2];
        if (f instanceof PdfName) gs.font = this.fontFromObj(this.resource(ctx.res, 'Font', f.name));
        gs.fontSize = n(1, 0);
        return;
      }
      case 'Tc':
        gs.charSpacing = n(1, 0);
        return;
      case 'Tw':
        gs.wordSpacing = n(1, 0);
        return;
      case 'Tz':
        gs.hScale = n(1, 0) / 100;
        return;
      case 'TL':
        gs.leading = n(1, 0);
        return;
      case 'Ts':
        gs.rise = n(1, 0);
        return;
      case 'Tr':
        gs.renderMode = clamp(Math.round(n(1, 0)), 0, 7);
        return;
      case 'Td':
        this.textMove(n(2, 0), n(2, 1));
        return;
      case 'TD':
        gs.leading = -n(2, 1);
        this.textMove(n(2, 0), n(2, 1));
        return;
      case 'Tm':
        if (L >= 6) {
          this.tlm = [n(6, 0), n(6, 1), n(6, 2), n(6, 3), n(6, 4), n(6, 5)];
          this.tm = this.tlm;
        }
        return;
      case 'T*':
        this.textMove(0, -gs.leading);
        return;
      case 'Tj': {
        const s = a[L - 1];
        if (s instanceof PdfString) this.showText(s.bytes);
        return;
      }
      case "'": {
        this.textMove(0, -gs.leading);
        const s = a[L - 1];
        if (s instanceof PdfString) this.showText(s.bytes);
        return;
      }
      case '"': {
        gs.wordSpacing = n(3, 0);
        gs.charSpacing = n(3, 1);
        this.textMove(0, -gs.leading);
        const s = a[L - 1];
        if (s instanceof PdfString) this.showText(s.bytes);
        return;
      }
      case 'TJ': {
        const arr = a[L - 1];
        if (!Array.isArray(arr)) return;
        for (const e of arr) {
          if (e instanceof PdfString) this.showText(e.bytes);
          else if (typeof e === 'number') this.advance((-e / 1000) * gs.fontSize * gs.hScale);
        }
        return;
      }
      default:
        // ri i BMC BDC EMC BX EX MP DP d0 d1 and unknown operators
        return;
    }
  }

  // -- graphics state ----------------------------------------------------------------------

  private colorOp(op: string, a: PdfObj[], ctx: StreamCtx): void {
    const gs = this.gs;
    const L = a.length;
    const n = (k: number, i: number): number => fin(a[L - k + i]);
    switch (op) {
      case 'g':
        gs.fillCs = CS_GRAY;
        gs.fill = { kind: 'rgb', rgb: csToRgb(CS_GRAY, [n(1, 0)]) };
        return;
      case 'G':
        gs.strokeCs = CS_GRAY;
        gs.stroke = { kind: 'rgb', rgb: csToRgb(CS_GRAY, [n(1, 0)]) };
        return;
      case 'rg':
        gs.fillCs = CS_RGB;
        gs.fill = { kind: 'rgb', rgb: [n(3, 0), n(3, 1), n(3, 2)] };
        return;
      case 'RG':
        gs.strokeCs = CS_RGB;
        gs.stroke = { kind: 'rgb', rgb: [n(3, 0), n(3, 1), n(3, 2)] };
        return;
      case 'k':
        gs.fillCs = CS_CMYK;
        gs.fill = { kind: 'rgb', rgb: cmykToRgb(n(4, 0), n(4, 1), n(4, 2), n(4, 3)) };
        return;
      case 'K':
        gs.strokeCs = CS_CMYK;
        gs.stroke = { kind: 'rgb', rgb: cmykToRgb(n(4, 0), n(4, 1), n(4, 2), n(4, 3)) };
        return;
      case 'cs': {
        const cs = this.colorSpace(a[L - 1], ctx.res);
        gs.fillCs = cs;
        gs.fill = this.initialPaint(cs);
        return;
      }
      case 'CS': {
        const cs = this.colorSpace(a[L - 1], ctx.res);
        gs.strokeCs = cs;
        gs.stroke = this.initialPaint(cs);
        return;
      }
      case 'sc':
      case 'scn':
        gs.fill = this.colorFromOperands(gs.fillCs, a, ctx);
        return;
      case 'SC':
      case 'SCN':
        gs.stroke = this.colorFromOperands(gs.strokeCs, a, ctx);
        return;
      default:
        return;
    }
  }

  private save(): void {
    if (this.stack.length >= MAX_GSTATE_DEPTH) {
      this.overflowQ++;
      return;
    }
    this.stack.push(this.gs);
    this.gs = { ...this.gs, openGroups: 0 };
  }

  private restore(): void {
    if (this.overflowQ > 0) {
      this.overflowQ--;
      return;
    }
    if (this.stack.length <= this.stackFloor) return;
    this.flushText();
    for (let i = 0; i < this.gs.openGroups && this.out.length > 1; i++) this.out.pop();
    this.gs = this.stack.pop()!;
  }

  private resource(res: PdfDict | null, category: string, name: string): PdfObj {
    if (!res) return null;
    const d = this.doc.dict(res.get(category));
    return d ? this.doc.resolve(d.get(name)) : null;
  }

  private extGState(nameObj: PdfObj | undefined, ctx: StreamCtx): void {
    if (!(nameObj instanceof PdfName)) return;
    const d = this.resource(ctx.res, 'ExtGState', nameObj.name);
    if (!(d instanceof PdfDict)) return;
    const gs = this.gs;
    const doc = this.doc;
    for (const [k, raw] of d.map) {
      const v = doc.resolve(raw);
      switch (k) {
        case 'LW':
          gs.lineWidth = Math.abs(fin(v, gs.lineWidth));
          break;
        case 'LC':
          gs.lineCap = clamp(Math.round(fin(v)), 0, 2);
          break;
        case 'LJ':
          gs.lineJoin = clamp(Math.round(fin(v)), 0, 2);
          break;
        case 'ML':
          gs.miterLimit = Math.max(1, fin(v, 10));
          break;
        case 'D':
          if (Array.isArray(v)) {
            const arr = doc.arr(v[0]);
            gs.dash = arr ? arr.map((x) => Math.abs(fin(doc.resolve(x)))) : [];
            gs.dashPhase = fin(doc.resolve(v[1]));
          }
          break;
        case 'CA':
          gs.strokeAlpha = clamp(fin(v, 1), 0, 1);
          break;
        case 'ca':
          gs.fillAlpha = clamp(fin(v, 1), 0, 1);
          break;
        case 'Font':
          if (Array.isArray(v) && v.length >= 2) {
            gs.font = this.fontFromObj(v[0]);
            gs.fontSize = fin(doc.resolve(v[1]));
          }
          break;
        case 'SMask':
          this.setSoftMask(v, ctx);
          break;
        case 'BM': {
          const bm = v instanceof PdfName ? v.name : Array.isArray(v) && v[0] instanceof PdfName ? v[0].name : 'Normal';
          if (bm !== 'Normal' && bm !== 'Compatible') this.warn(`Blend mode "${bm}" was replaced by normal blending.`);
          break;
        }
        default:
          break;
      }
    }
  }

  // -- soft masks --------------------------------------------------------------------------

  private fillAlpha(): number {
    return this.gs.fillAlpha * (this.gs.softMask?.alpha ?? 1);
  }

  private strokeAlpha(): number {
    return this.gs.strokeAlpha * (this.gs.softMask?.alpha ?? 1);
  }

  private setSoftMask(v: PdfObj, ctx: StreamCtx): void {
    this.flushText();
    this.clearSoftMask();
    if (v === null || isName(v, 'None')) return;
    const d = this.doc.dict(v);
    const mask = d ? this.evalSoftMask(d, ctx) : null;
    if (!mask) {
      this.warn(
        'A soft mask (opacity mask) was too complex to convert; the masked artwork is shown unmasked. ' +
          'Simple opacity masks and gradient-opacity masks are supported.',
      );
      return;
    }
    const gs = this.gs;
    const state: MaskState = {
      level: this.stack.length,
      groupsBefore: gs.openGroups,
      groupsAfter: gs.openGroups,
      clipKey: gs.clipKey,
      clipBounds: gs.clipBounds,
      clipIsRect: gs.clipIsRect,
      clippedOut: gs.clippedOut,
    };
    for (const c of mask.clips) this.clipTo(c.commands, c.fillRule ?? 'nonzero');
    state.groupsAfter = gs.openGroups;
    gs.softMask = mask.alpha === 1 && !mask.ramp ? null : { alpha: mask.alpha, ramp: mask.ramp };
    gs.maskState = state;
  }

  /** Ends the current soft mask; its clip groups are closed when nothing was nested inside since. */
  private clearSoftMask(): void {
    const gs = this.gs;
    const st = gs.maskState;
    if (st && st.level === this.stack.length && gs.openGroups === st.groupsAfter) {
      for (let i = st.groupsBefore; i < st.groupsAfter && this.out.length > 1; i++) this.out.pop();
      gs.openGroups = st.groupsBefore;
      gs.clipKey = st.clipKey;
      gs.clipBounds = st.clipBounds;
      gs.clipIsRect = st.clipIsRect;
      gs.clippedOut = st.clippedOut;
    }
    gs.softMask = null;
    gs.maskState = null;
  }

  /**
   * Renders the mask group in isolation and reduces it to opacity + clips. Supported: one filled
   * shape (solid → constant opacity, gradient → opacity ramp) over a black backdrop, or an empty
   * mask. Anything else returns null.
   */
  private evalSoftMask(sm: PdfDict, ctx: StreamCtx): (SoftMask & { clips: VectorClip[] }) | null {
    const doc = this.doc;
    const g = doc.resolve(sm.get('G'));
    if (!(g instanceof PdfStream)) return null;
    const luminosity = doc.name(sm.get('S')) !== 'Alpha';
    let tr = (x: number): number => x;
    const trObj = doc.resolve(sm.get('TR'));
    if (trObj !== null && trObj !== undefined && !isName(trObj, 'Identity')) {
      const fn = parseFunction(doc, trObj, this.fnCache);
      if (!fn) return null;
      tr = (x) => clamp(fn.call([x])[0] ?? x, 0, 1);
    }
    let backdrop = 0;
    const bc = doc.nums(sm.get('BC'));
    if (luminosity && bc && bc.length > 0) {
      const grp = doc.dict(g.dict.get('Group'));
      const csObj = grp?.get('CS') ?? new PdfName(bc.length === 1 ? 'DeviceGray' : bc.length === 4 ? 'DeviceCMYK' : 'DeviceRGB');
      backdrop = luminance(csToRgb(this.colorSpace(csObj, ctx.res), bc));
    }

    const savedGs = this.gs;
    const savedOut = this.out;
    const sink: VectorItem[] = [];
    this.out = [sink];
    const black: PaintSpec = { kind: 'rgb', rgb: [0, 0, 0] };
    this.gs = {
      ...savedGs,
      fillCs: CS_GRAY,
      strokeCs: CS_GRAY,
      fill: black,
      stroke: black,
      fillAlpha: 1,
      strokeAlpha: 1,
      softMask: null,
      maskState: null,
      lineWidth: 1,
      dash: [],
      dashPhase: 0,
      renderMode: 0,
      clipKey: '',
      clipBounds: [-1e12, -1e12, 1e12, 1e12],
      clipIsRect: true,
      clippedOut: false,
      openGroups: 0,
    };
    try {
      this.doForm(g, ctx);
    } finally {
      this.out = savedOut;
      this.gs = savedGs;
    }

    const leaves: { item: VectorItem; clips: VectorClip[]; opacity: number }[] = [];
    let nested = false;
    const walk = (items: readonly VectorItem[], clips: VectorClip[], opacity: number): void => {
      for (const it of items) {
        if (it.type !== 'group') leaves.push({ item: it, clips, opacity });
        else if (it.transform) nested = true;
        else walk(it.items, it.clip ? [...clips, it.clip] : clips, opacity * (it.opacity ?? 1));
      }
    };
    walk(sink, [], 1);
    if (nested) return null;
    if (leaves.length === 0) return { alpha: luminosity ? tr(backdrop) : 0, ramp: null, clips: [] };
    if (leaves.length !== 1 || backdrop > 0.002) return null;
    const { item, clips, opacity } = leaves[0];
    if (item.type !== 'path' || item.stroke || !item.fill || item.transform) return null;
    const shape: VectorClip = { commands: item.commands };
    if (item.fillRule === 'evenodd') shape.fillRule = 'evenodd';
    const allClips = [...clips, shape];
    const a = opacity * (item.fillOpacity ?? 1);
    const f = item.fill;
    if (f.type === 'solid') {
      return { alpha: tr((luminosity ? hexLuminance(f.color) : 1) * a), ramp: null, clips: allClips };
    }
    const stops = f.stops.map((st) => ({
      offset: st.offset,
      color: '#000000',
      opacity: tr((luminosity ? hexLuminance(st.color) : 1) * a * (st.opacity ?? 1)),
    }));
    if (stops.every((st) => Math.abs(st.opacity - stops[0].opacity) < 1e-3)) {
      return { alpha: stops[0].opacity, ramp: null, clips: allClips };
    }
    return { alpha: 1, ramp: { ...f, stops }, clips: allClips };
  }

  /** Applies the current opacity ramp to a paint; null when that cannot be expressed exactly. */
  private rampPaint(p: VectorPaint, toLocal: Matrix2D | null): VectorPaint | null {
    const ramp = this.gs.softMask?.ramp;
    if (!ramp) return p;
    const r: GradientPaint = toLocal ? { ...ramp, transform: ramp.transform ? mul(toLocal, ramp.transform) : toLocal } : ramp;
    if (p.type === 'solid') {
      const stops = r.stops.map((st) => {
        const out: VectorGradientStop = { offset: st.offset, color: p.color };
        if ((st.opacity ?? 1) < 1 - 1e-6) out.opacity = st.opacity;
        return out;
      });
      return { ...r, stops };
    }
    if (p.type === r.type && sameGradientField(p, r)) return { ...p, stops: combineStops(p.stops, r.stops) };
    return null;
  }

  private rampWarning(): void {
    this.warn('A gradient opacity mask could only be applied approximately (shown without the opacity gradient).');
  }

  private fontFromObj(obj: PdfObj | undefined): FontInfo {
    const d = this.doc.dict(obj);
    if (!d) {
      this.warn('A font used by the drawing is missing; Helvetica was used instead.');
      return (this.defaultFont ??= fallbackFont());
    }
    let f = this.fontCache.get(d);
    if (!f) {
      f = loadFont(this.doc, d, this.warn);
      this.fontCache.set(d, f);
      if (f.type3) this.warn('Type 3 (drawn) font glyphs were imported as ordinary text.');
    }
    return f;
  }

  // -- colour ------------------------------------------------------------------------------

  private colorSpace(obj: PdfObj | undefined, res: PdfDict | null, depth = 0): ColorSpace {
    const o = this.doc.resolve(obj);
    if (depth > 8) return CS_GRAY;
    if (o instanceof PdfName) {
      switch (o.name) {
        case 'DeviceGray':
        case 'G':
        case 'CalGray':
          return CS_GRAY;
        case 'DeviceRGB':
        case 'RGB':
        case 'CalRGB':
          return CS_RGB;
        case 'DeviceCMYK':
        case 'CMYK':
          return CS_CMYK;
        case 'Pattern':
          return { kind: 'pattern', base: null };
        default: {
          const r = this.resource(res, 'ColorSpace', o.name);
          if (r !== null) return this.colorSpace(r, res, depth + 1);
          this.warn(`Unknown colour space "${o.name}" was treated as grey.`);
          return CS_GRAY;
        }
      }
    }
    if (Array.isArray(o) && o.length > 0) {
      const hit = this.csCache.get(o);
      if (hit) return hit;
      const cs = this.parseCsArray(o, res, depth);
      this.csCache.set(o, cs);
      return cs;
    }
    return CS_GRAY;
  }

  private parseCsArray(o: PdfObj[], res: PdfDict | null, depth: number): ColorSpace {
    const doc = this.doc;
    const family = doc.name(o[0]);
    switch (family) {
      case 'DeviceGray':
      case 'CalGray':
      case 'G':
        return CS_GRAY;
      case 'DeviceRGB':
      case 'CalRGB':
      case 'RGB':
        return CS_RGB;
      case 'DeviceCMYK':
      case 'CMYK':
        return CS_CMYK;
      case 'ICCBased': {
        const s = doc.resolve(o[1]);
        const sd = s instanceof PdfStream ? s.dict : null;
        const nComp = sd ? doc.num(sd.get('N'), 0) : 0;
        if (nComp === 1) return CS_GRAY;
        if (nComp === 3) return CS_RGB;
        if (nComp === 4) return CS_CMYK;
        if (sd && sd.has('Alternate')) return this.colorSpace(sd.get('Alternate'), res, depth + 1);
        return CS_RGB;
      }
      case 'Lab': {
        const d = doc.dict(o[1]);
        const wp = d ? doc.nums(d.get('WhitePoint')) : null;
        const range = d ? doc.nums(d.get('Range')) : null;
        return {
          kind: 'lab',
          wp: [wp?.[0] ?? 0.9642, wp?.[1] ?? 1, wp?.[2] ?? 0.8249],
          range: range && range.length >= 4 ? range : [-100, 100, -100, 100],
        };
      }
      case 'Indexed':
      case 'I': {
        const base = this.colorSpace(o[1], res, depth + 1);
        const hival = Math.max(0, Math.round(doc.num(o[2])));
        const lk = doc.resolve(o[3]);
        const lookup = lk instanceof PdfString ? lk.bytes : lk instanceof PdfStream ? doc.decode(lk).data : new Uint8Array(0);
        return { kind: 'indexed', base, hival, lookup };
      }
      case 'Separation':
      case 'DeviceN': {
        const namesObj = doc.resolve(o[1]);
        const names =
          family === 'Separation'
            ? [namesObj instanceof PdfName ? namesObj.name : '']
            : Array.isArray(namesObj)
              ? namesObj.map((x) => doc.name(x) ?? '')
              : [''];
        const alt = this.colorSpace(o[2], res, depth + 1);
        const fn = parseFunction(doc, o[3], this.fnCache);
        const none = names.every((nm) => nm === 'None');
        const all = names.length === 1 && names[0] === 'All';
        if (!fn && !none && !all) {
          this.warn('A spot-colour tint transform could not be evaluated; spot colours were approximated as grey tints.');
        }
        return { kind: 'separation', n: Math.max(1, names.length), alt, fn, none, all };
      }
      case 'Pattern':
        return { kind: 'pattern', base: o.length > 1 ? this.colorSpace(o[1], res, depth + 1) : null };
      default:
        this.warn(`Unsupported colour space "${family ?? '?'}" was treated as grey.`);
        return CS_GRAY;
    }
  }

  private initialPaint(cs: ColorSpace): PaintSpec {
    if (cs.kind === 'pattern') return { kind: 'none' };
    if (cs.kind === 'separation' && cs.none) return { kind: 'none' };
    return { kind: 'rgb', rgb: csToRgb(cs, csDefault(cs)) };
  }

  private colorFromOperands(cs: ColorSpace, a: PdfObj[], ctx: StreamCtx): PaintSpec {
    const nums = a.filter((v): v is number => typeof v === 'number');
    if (cs.kind === 'pattern') {
      const last = a[a.length - 1];
      if (!(last instanceof PdfName)) return { kind: 'none' };
      const pat = this.resource(ctx.res, 'Pattern', last.name);
      if (pat === null) return { kind: 'none' };
      const base = cs.base ? csToRgb(cs.base, nums.slice(-csComponents(cs.base))) : null;
      return { kind: 'pattern', pattern: pat, base, patBase: this.streamBase };
    }
    if (cs.kind === 'separation' && cs.none) return { kind: 'none' };
    const nc = csComponents(cs);
    const comps = nums.slice(-nc);
    while (comps.length < nc) comps.push(0);
    return { kind: 'rgb', rgb: csToRgb(cs, comps) };
  }

  /** A representative solid colour for a paint (image masks, text in pattern colour). */
  private paintColor(p: PaintSpec): RGB {
    if (p.kind === 'rgb') return p.rgb;
    if (p.kind === 'pattern') return p.base ?? this.tilingColor(p.pattern);
    return [0, 0, 0];
  }

  private makePaint(spec: PaintSpec, toLocal: Matrix2D | null): VectorPaint | null {
    if (spec.kind === 'none') return null;
    if (spec.kind === 'rgb') return { type: 'solid', color: rgbHex(spec.rgb) };
    const pat = spec.pattern;
    const pd = pat instanceof PdfStream ? pat.dict : pat instanceof PdfDict ? pat : null;
    if (!pd) return null;
    const type = this.doc.num(pd.get('PatternType'), 0);
    if (type === 2) {
      const pm = matrixFrom(this.doc.nums(pd.get('Matrix'))) ?? IDENTITY;
      const g2v = mul(spec.patBase, pm);
      return this.shadingPaint(pd.get('Shading'), toLocal ? mul(toLocal, g2v) : g2v);
    }
    if (type === 1) {
      this.warn('Tiling pattern fills (hatching, textures) were replaced by a solid colour.');
      const paintType = this.doc.num(pd.get('PaintType'), 1);
      return { type: 'solid', color: rgbHex(paintType === 2 && spec.base ? spec.base : this.tilingColor(pat)) };
    }
    return null;
  }

  /** `m` maps shading space → the painted item's local space. */
  private shadingPaint(shObj: PdfObj | undefined, m: Matrix2D): VectorPaint | null {
    const doc = this.doc;
    const d = doc.dictOrStreamDict(shObj);
    if (!d) return null;
    const type = doc.num(d.get('ShadingType'), 0);
    const cs = this.colorSpace(d.get('ColorSpace'), null);
    const fn = parseFunction(doc, d.get('Function'), this.fnCache);
    if (type === 2 || type === 3) {
      const coords = doc.nums(d.get('Coords'));
      if (!coords || coords.length < (type === 2 ? 4 : 6)) return null;
      const domain = doc.nums(d.get('Domain')) ?? [0, 1];
      return buildGradient(type, coords, sampleStops(fn, cs, domain[0] ?? 0, domain[1] ?? 1), m);
    }
    let rgb: RGB = [0.5, 0.5, 0.5];
    const bg = doc.nums(d.get('Background'));
    if (type === 1) {
      this.warn('Function-based shadings were replaced by a solid colour.');
      const dom = doc.nums(d.get('Domain')) ?? [0, 1, 0, 1];
      if (fn) rgb = csToRgb(cs, fn.call([(dom[0] + dom[1]) / 2, (dom[2] + dom[3]) / 2]));
    } else {
      this.warn('Mesh gradients (gradient meshes, free-form gradients) were replaced by a solid colour.');
      if (bg) rgb = csToRgb(cs, bg);
    }
    return { type: 'solid', color: rgbHex(rgb) };
  }

  private tilingColor(pat: PdfObj): RGB {
    if (!(pat instanceof PdfStream)) return [0.5, 0.5, 0.5];
    const hit = this.tilingCache.get(pat);
    if (hit) return hit;
    let rgb: RGB = [0.5, 0.5, 0.5];
    try {
      const data = this.doc.decode(pat).data;
      const lex = new Lexer(data, 0, Math.min(data.length, 1_000_000));
      let nums: number[] = [];
      let strokeRgb: RGB | null = null;
      for (let i = 0; i < 200_000; i++) {
        const t = lex.next();
        if (t === T_EOF) break;
        if (typeof t === 'number') {
          nums.push(t);
          if (nums.length > 8) nums = nums.slice(-8);
          continue;
        }
        if (t instanceof PdfCmd) {
          const c = t.cmd;
          const k = nums.length;
          let col: RGB | null = null;
          if ((c === 'g' || c === 'G') && k >= 1) col = csToRgb(CS_GRAY, nums.slice(-1));
          else if ((c === 'rg' || c === 'RG') && k >= 3) col = csToRgb(CS_RGB, nums.slice(-3));
          else if ((c === 'k' || c === 'K') && k >= 4) col = csToRgb(CS_CMYK, nums.slice(-4));
          else if (c === 'sc' || c === 'scn' || c === 'SC' || c === 'SCN') {
            col = k >= 4 ? csToRgb(CS_CMYK, nums.slice(-4)) : k >= 3 ? csToRgb(CS_RGB, nums.slice(-3)) : k >= 1 ? csToRgb(CS_GRAY, nums.slice(-1)) : null;
          }
          if (col) {
            if (c === c.toLowerCase()) {
              rgb = col;
              strokeRgb = null;
              break;
            }
            strokeRgb ??= col;
          }
        }
        nums = [];
      }
      if (strokeRgb) rgb = strokeRgb;
    } catch {
      // keep grey
    }
    this.tilingCache.set(pat, rgb);
    return rgb;
  }

  // -- paths -------------------------------------------------------------------------------

  private moveTo(x: number, y: number): void {
    this.path.push({ op: 'M', x, y });
    this.cx = this.sx = x;
    this.cy = this.sy = y;
  }

  private lineTo(x: number, y: number): void {
    if (this.path.length === 0) {
      this.moveTo(x, y);
      return;
    }
    this.path.push({ op: 'L', x, y });
    this.cx = x;
    this.cy = y;
  }

  private curveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    if (this.path.length === 0) this.moveTo(x1, y1);
    this.path.push({ op: 'C', x1, y1, x2, y2, x, y });
    this.cx = x;
    this.cy = y;
  }

  private closePath(): void {
    if (this.path.length > 0 && this.path[this.path.length - 1].op !== 'Z') this.path.push({ op: 'Z' });
    this.cx = this.sx;
    this.cy = this.sy;
  }

  private endPath(): void {
    if (this.pendingClip) {
      const rule = this.pendingClip;
      this.pendingClip = null;
      this.applyClip(rule);
    }
    this.path = [];
  }

  private emit(item: VectorItem): void {
    this.out[this.out.length - 1].push(item);
  }

  private paint(doFill: boolean, doStroke: boolean, evenOdd: boolean): void {
    const gs = this.gs;
    const cmds = this.path;
    if (gs.clippedOut || cmds.length === 0) return;
    if (!cmds.some((c) => c.op !== 'M')) return;
    let fillSpec = doFill && gs.fill.kind !== 'none' ? gs.fill : null;
    const strokeSpec = doStroke && gs.stroke.kind !== 'none' ? gs.stroke : null;
    if (!fillSpec && !strokeSpec) return;
    this.flushText();
    if (fillSpec?.kind === 'pattern' && this.tileFill(fillSpec, cmds, evenOdd)) {
      fillSpec = null;
      if (!strokeSpec) return;
    }
    const m = gs.ctm;
    // A stroke under a non-uniform transform keeps its local geometry so the pen shape is right.
    const keepLocal = strokeSpec !== null && !isSimilarity(m);
    let toLocal: Matrix2D | null = null;
    const item: VectorPathItem = { type: 'path', commands: [] };
    if (keepLocal) {
      toLocal = invertMatrix2D(m);
      if (!toLocal) return;
      item.commands = cmds;
      item.transform = m;
    } else {
      if (!(matScale(m) > 0) && !strokeSpec) return;
      item.commands = transformCommands(cmds, m);
    }
    item.fill = null;
    if (fillSpec) {
      let p = this.makePaint(fillSpec, toLocal);
      if (p && gs.softMask?.ramp) {
        const rp = this.rampPaint(p, toLocal);
        if (rp) p = rp;
        else this.rampWarning();
      }
      if (p) {
        item.fill = p;
        const fa = this.fillAlpha();
        if (fa < 1) item.fillOpacity = fa;
        if (evenOdd) item.fillRule = 'evenodd';
      }
    }
    item.stroke = null;
    if (strokeSpec) {
      let p = this.makePaint(strokeSpec, toLocal);
      if (p && gs.softMask?.ramp) {
        const rp = this.rampPaint(p, toLocal);
        if (rp) p = rp;
        else this.rampWarning();
      }
      if (p) {
        const scale = keepLocal ? 1 : matScale(m);
        let width = gs.lineWidth * scale;
        if (!(width > 0)) width = keepLocal ? HAIRLINE / Math.max(matScale(m), 1e-9) : HAIRLINE;
        const st: VectorStroke = { paint: p, width };
        const sa = this.strokeAlpha();
        if (sa < 1) st.opacity = sa;
        if (gs.lineCap === 1) st.lineCap = 'round';
        else if (gs.lineCap === 2) st.lineCap = 'square';
        if (gs.lineJoin === 1) st.lineJoin = 'round';
        else if (gs.lineJoin === 2) st.lineJoin = 'bevel';
        else st.miterLimit = gs.miterLimit;
        if (gs.dash.length > 0 && gs.dash.some((v) => v > 0)) {
          st.dash = gs.dash.map((v) => v * scale);
          if (gs.dashPhase) st.dashOffset = gs.dashPhase * scale;
        }
        item.stroke = st;
      }
    }
    if (!item.fill && !item.stroke) return;
    this.emit(item);
  }

  /**
   * Draws a tiling-pattern fill (hatching, pattern swatches, Skia's single-tile wrappers) as real
   * vector tiles clipped to the shape. Returns false when a flat colour has to be used instead.
   */
  private tileFill(spec: Extract<PaintSpec, { kind: 'pattern' }>, cmds: PathCommand[], evenOdd: boolean): boolean {
    const pat = spec.pattern;
    if (!(pat instanceof PdfStream)) return false;
    const doc = this.doc;
    const d = pat.dict;
    if (doc.num(d.get('PatternType'), 0) !== 1) return false;
    const bbox = doc.nums(d.get('BBox'));
    const xStep = Math.abs(doc.num(d.get('XStep'), 0));
    const yStep = Math.abs(doc.num(d.get('YStep'), 0));
    if (!bbox || bbox.length < 4 || !(xStep > 0) || !(yStep > 0)) return false;
    const bx0 = Math.min(bbox[0], bbox[2]);
    const by0 = Math.min(bbox[1], bbox[3]);
    const bx1 = Math.max(bbox[0], bbox[2]);
    const by1 = Math.max(bbox[1], bbox[3]);
    if (!(bx1 > bx0 && by1 > by0)) return false;
    if (this.formStack.has(pat) || this.formStack.size >= MAX_FORM_DEPTH || this.stack.length >= MAX_GSTATE_DEPTH - 2) return false;
    const pm = mul(spec.patBase, matrixFrom(doc.nums(d.get('Matrix'))) ?? IDENTITY);
    const inv = invertMatrix2D(pm);
    if (!inv) return false;
    const shape = transformCommands(cmds, this.gs.ctm);
    const sb = commandsBounds(shape);
    const visible = sb ? intersectBox(sb, this.gs.clipBounds) : null;
    if (!visible) return true;
    const pb = boundsOfPoints(boxCorners(visible).map(([x, y]) => tf(inv, x, y)));
    if (!pb) return false;
    // Tiles whose cell overlaps the visible part of the shape (touching edges do not count).
    const i0 = Math.floor((pb[0] - bx1) / xStep + 1e-9) + 1;
    const i1 = Math.ceil((pb[2] - bx0) / xStep - 1e-9) - 1;
    const j0 = Math.floor((pb[1] - by1) / yStep + 1e-9) + 1;
    const j1 = Math.ceil((pb[3] - by0) / yStep - 1e-9) - 1;
    if (i1 < i0 || j1 < j0) return true;
    const tiles = (i1 - i0 + 1) * (j1 - j0 + 1);
    let dec: DecodedStream;
    try {
      dec = doc.decode(pat);
    } catch {
      return false;
    }
    if (dec.unsupported || dec.jpeg) return false;
    if (tiles > MAX_TILES || tiles * Math.max(1, dec.data.length) > MAX_TILE_BYTES) return false;
    const res = doc.dict(d.get('Resources'));
    const uncoloured = doc.num(d.get('PaintType'), 1) === 2;
    const alpha = this.fillAlpha();
    const savedBase = this.streamBase;
    const savedPath = this.path;
    const savedClip = this.pendingClip;
    const savedTm = this.tm;
    const savedTlm = this.tlm;
    const savedLock = this.lockedColor;
    this.save();
    this.formStack.add(pat);
    try {
      const g = this.gs;
      if (alpha < 1) {
        const grp: VectorGroupItem = { type: 'group', items: [], opacity: alpha };
        this.emit(grp);
        this.out.push(grp.items);
        g.openGroups++;
      }
      this.clipTo(shape, evenOdd ? 'evenodd' : 'nonzero');
      // The cell is painted with the pattern's own initial graphics state.
      const colour: PaintSpec = { kind: 'rgb', rgb: uncoloured && spec.base ? spec.base : [0, 0, 0] };
      Object.assign(g, {
        fillCs: CS_GRAY,
        strokeCs: CS_GRAY,
        fill: colour,
        stroke: colour,
        lineWidth: 1,
        lineCap: 0,
        lineJoin: 0,
        miterLimit: 10,
        dash: [],
        dashPhase: 0,
        fillAlpha: 1,
        strokeAlpha: 1,
        softMask: g.softMask?.ramp ? { alpha: 1, ramp: g.softMask.ramp } : null,
        maskState: null,
        renderMode: 0,
      });
      this.lockedColor = uncoloured;
      const cell = polygonCommands([
        [bx0, by0],
        [bx1, by0],
        [bx1, by1],
        [bx0, by1],
      ]);
      for (let j = j0; j <= j1 && !this.aborted; j++) {
        for (let i = i0; i <= i1 && !this.aborted; i++) {
          this.save();
          const t = this.gs;
          t.ctm = mul(pm, [1, 0, 0, 1, i * xStep, j * yStep]);
          this.clipTo(transformCommands(cell, t.ctm), 'nonzero');
          this.path = [];
          this.pendingClip = null;
          this.streamBase = t.ctm;
          this.tm = IDENTITY;
          this.tlm = IDENTITY;
          this.run(dec.data, { res, depth: this.formStack.size });
          this.flushText();
          this.restore();
        }
      }
    } finally {
      this.formStack.delete(pat);
      this.restore();
      this.lockedColor = savedLock;
      this.streamBase = savedBase;
      this.path = savedPath;
      this.pendingClip = savedClip;
      this.tm = savedTm;
      this.tlm = savedTlm;
    }
    return true;
  }

  private applyClip(rule: 'nonzero' | 'evenodd'): void {
    const gs = this.gs;
    if (gs.clippedOut) return;
    this.flushText();
    if (this.path.length === 0) {
      gs.clippedOut = true;
      return;
    }
    this.clipTo(transformCommands(this.path, gs.ctm), rule);
  }

  /** Intersects the clip with an outline given in viewBox space. */
  private clipTo(cmds: PathCommand[], rule: 'nonzero' | 'evenodd'): void {
    const gs = this.gs;
    if (gs.clippedOut) return;
    const bounds = commandsBounds(cmds);
    const nb = bounds ? intersectBox(gs.clipBounds, bounds) : null;
    if (!nb) {
      gs.clippedOut = true;
      return;
    }
    const rect = rectOf(cmds);
    if (rect && gs.clipIsRect && boxContains(rect, gs.clipBounds)) return; // no-op clip
    const key = rule + JSON.stringify(cmds);
    if (key === gs.clipKey) return;
    const clip: VectorClip = { commands: cmds };
    if (rule === 'evenodd') clip.fillRule = 'evenodd';
    const group: VectorGroupItem = { type: 'group', items: [], clip };
    this.emit(group);
    this.out.push(group.items);
    gs.openGroups++;
    gs.clipKey = key;
    gs.clipBounds = nb;
    gs.clipIsRect = gs.clipIsRect && rect !== null;
  }

  private shadingOp(nameObj: PdfObj | undefined, ctx: StreamCtx): void {
    const gs = this.gs;
    if (gs.clippedOut || !(nameObj instanceof PdfName)) return;
    const sh = this.resource(ctx.res, 'Shading', nameObj.name);
    if (sh === null) return;
    this.flushText();
    let paint = this.shadingPaint(sh, gs.ctm);
    if (!paint) return;
    if (gs.softMask?.ramp) {
      const rp = this.rampPaint(paint, null);
      if (rp) paint = rp;
      else this.rampWarning();
    }
    const doc = this.doc;
    const box = gs.clipBounds;
    let cmds = rectCommands(box);
    let full = true;
    const d = doc.dictOrStreamDict(sh);
    const inv = invertMatrix2D(gs.ctm);
    if (d && inv) {
      const type = doc.num(d.get('ShadingType'));
      const ext = doc.arr(d.get('Extend'));
      const e0 = ext ? doc.resolve(ext[0]) === true : false;
      const e1 = ext ? doc.resolve(ext[1]) === true : false;
      const c = doc.nums(d.get('Coords'));
      if (type === 2 && c && c.length >= 4 && (!e0 || !e1)) {
        // Axial shading that is not extended: only the band between the end points is painted.
        const dx = c[2] - c[0];
        const dy = c[3] - c[1];
        const len = Math.hypot(dx, dy);
        if (len > 0) {
          let Lx = len;
          for (const [x, y] of boxCorners(box)) {
            const [u, v] = tf(inv, x, y);
            Lx = Math.max(Lx, Math.hypot(u - c[0], v - c[1]), Math.hypot(u - c[2], v - c[3]));
          }
          const ux = dx / len;
          const uy = dy / len;
          const nx = -uy * Lx;
          const ny = ux * Lx;
          const s0: [number, number] = e0 ? [c[0] - ux * Lx, c[1] - uy * Lx] : [c[0], c[1]];
          const s1: [number, number] = e1 ? [c[2] + ux * Lx, c[3] + uy * Lx] : [c[2], c[3]];
          const poly: [number, number][] = [
            [s0[0] + nx, s0[1] + ny],
            [s1[0] + nx, s1[1] + ny],
            [s1[0] - nx, s1[1] - ny],
            [s0[0] - nx, s0[1] - ny],
          ];
          cmds = polygonCommands(poly.map(([x, y]) => tf(gs.ctm, x, y)));
          full = false;
        }
      } else if (type === 3 && c && c.length >= 6 && !e1 && c[0] === c[3] && c[1] === c[4]) {
        cmds = transformCommands(circleCommands(c[3], c[4], Math.max(c[2], c[5])), gs.ctm);
        full = false;
      }
    }
    const item: VectorPathItem = { type: 'path', commands: cmds, fill: paint, stroke: null };
    const fa = this.fillAlpha();
    if (fa < 1) item.fillOpacity = fa;
    this.emit(item);
    if (full) this.shadingFills.add(item);
  }

  // -- XObjects ----------------------------------------------------------------------------

  private doXObject(nameObj: PdfObj | undefined, ctx: StreamCtx): void {
    if (!(nameObj instanceof PdfName)) return;
    const xo = this.resource(ctx.res, 'XObject', nameObj.name);
    if (!(xo instanceof PdfStream)) return;
    const st = this.doc.name(xo.dict.get('Subtype'));
    if (st === 'Image') this.doImage(xo, ctx);
    else if (st === 'Form' || (st === null && xo.dict.has('BBox'))) this.doForm(xo, ctx);
    else if (st === 'PS') this.warn('Embedded PostScript (PS XObject) was skipped.');
  }

  private doForm(xo: PdfStream, ctx: StreamCtx): void {
    if (this.gs.clippedOut) return;
    if (ctx.depth >= MAX_FORM_DEPTH || this.formStack.has(xo) || this.stack.length >= MAX_GSTATE_DEPTH) {
      this.warn('A recursive or too deeply nested group (form XObject) was skipped.');
      return;
    }
    let dec: DecodedStream;
    try {
      dec = this.doc.decode(xo);
    } catch {
      this.warn('A group (form XObject) could not be decoded and was skipped.');
      return;
    }
    if (dec.unsupported || dec.jpeg) return;
    this.flushText();
    const doc = this.doc;
    const d = xo.dict;
    const matrix = matrixFrom(doc.nums(d.get('Matrix'))) ?? IDENTITY;
    const bbox = doc.nums(d.get('BBox'));
    const res = doc.dict(d.get('Resources')) ?? ctx.res;
    const group = doc.dict(d.get('Group'));
    const transparency = group !== null && doc.name(group.get('S')) === 'Transparency';
    const savedBase = this.streamBase;
    const savedPath = this.path;
    const savedClip = this.pendingClip;
    const savedTm = this.tm;
    const savedTlm = this.tlm;
    this.save();
    const gs = this.gs;
    gs.ctm = mul(gs.ctm, matrix);
    if (transparency) {
      // Group opacity (and a constant soft mask) apply to the composited group as a whole.
      const fa = this.fillAlpha();
      if (fa < 1) {
        const g: VectorGroupItem = { type: 'group', items: [], opacity: fa };
        this.emit(g);
        this.out.push(g.items);
        gs.openGroups++;
      }
      gs.fillAlpha = 1;
      gs.strokeAlpha = 1;
      gs.softMask = gs.softMask?.ramp ? { alpha: 1, ramp: gs.softMask.ramp } : null;
    }
    if (bbox && bbox.length >= 4) {
      const [x0, y0, x1, y1] = bbox;
      this.path = polygonCommands([
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ]);
      this.applyClip('nonzero');
    }
    this.path = [];
    this.pendingClip = null;
    this.streamBase = gs.ctm;
    this.formStack.add(xo);
    try {
      this.run(dec.data, { res, depth: ctx.depth + 1 });
    } finally {
      this.flushText();
      this.formStack.delete(xo);
      this.restore();
      this.streamBase = savedBase;
      this.path = savedPath;
      this.pendingClip = savedClip;
      this.tm = savedTm;
      this.tlm = savedTlm;
    }
  }

  private doImage(xo: PdfStream, ctx: StreamCtx): void {
    const gs = this.gs;
    if (gs.clippedOut) return;
    this.flushText();
    const doc = this.doc;
    const d = xo.dict;
    const w = Math.round(doc.num(d.get('Width') ?? d.get('W')));
    const h = Math.round(doc.num(d.get('Height') ?? d.get('H')));
    if (!(w > 0 && h > 0)) {
      this.warn('An image with invalid dimensions was skipped.');
      return;
    }
    const m = mul(gs.ctm, [1, 0, 0, -1, 0, 1]);
    if (!(matScale(m) > 0)) return;
    let dec: DecodedStream;
    try {
      dec = doc.decode(xo);
    } catch {
      this.warn('An image could not be decoded and was skipped.');
      return;
    }
    const isMask = doc.resolve(d.get('ImageMask') ?? d.get('IM')) === true;
    let item: VectorItem;
    if (dec.unsupported) {
      this.warn(`${dec.unsupported} images cannot be imported; a grey placeholder was inserted.`);
      item = {
        type: 'path',
        commands: transformCommands(polygonCommands(boxCorners([0, 0, 1, 1])), m),
        fill: { type: 'solid', color: '#c8c8c8' },
        stroke: null,
      };
    } else if (dec.jpeg && !isMask) {
      const cs = d.has('ColorSpace') ? this.colorSpace(d.get('ColorSpace'), ctx.res) : null;
      if (cs && (cs.kind === 'cmyk' || (cs.kind === 'separation' && cs.n > 1))) {
        this.warn('CMYK JPEG images were embedded unchanged; colours may look different in some viewers.');
      }
      if (d.has('SMask') || d.has('Mask')) this.warn('The transparency mask of a JPEG image was dropped.');
      const img: VectorImageItem = {
        type: 'image',
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        href: `data:image/jpeg;base64,${toBase64(dec.data)}`,
        mimeType: 'image/jpeg',
        pixelWidth: w,
        pixelHeight: h,
      };
      placeImage(img, m);
      item = img;
    } else if (dec.jpeg) {
      this.warn('A JPEG-compressed image mask could not be decoded and was skipped.');
      return;
    } else {
      if (w * h > MAX_IMAGE_PIXELS) {
        this.warn('An image larger than 50 megapixels was skipped.');
        return;
      }
      const rgba = this.imageRgba(d, dec.data, w, h, isMask, ctx);
      if (!rgba) return;
      const shownWidthIn = Math.hypot(m[0], m[1]) / 72;
      const dpi = shownWidthIn > 0 ? clamp(Math.round(w / shownWidthIn), 1, 100000) : 300;
      const png = encodeRgbaToPng(w, h, rgba, dpi);
      const img: VectorImageItem = {
        type: 'image',
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        href: `data:image/png;base64,${toBase64(png)}`,
        mimeType: 'image/png',
        pixelWidth: w,
        pixelHeight: h,
      };
      placeImage(img, m);
      item = img;
    }
    if (gs.softMask?.ramp) this.rampWarning();
    const fa = this.fillAlpha();
    if (fa < 1) item.opacity = fa;
    this.emit(item);
  }

  private imageRgba(d: PdfDict, input: Uint8Array, w: number, h: number, isMask: boolean, ctx: StreamCtx): Uint8Array | null {
    const doc = this.doc;
    const out = new Uint8Array(w * h * 4);
    const decodeArr = doc.nums(d.get('Decode') ?? d.get('D'));
    if (isMask) {
      const paintBit = decodeArr && decodeArr[0] === 1 ? 1 : 0;
      const rgb = this.paintColor(this.gs.fill).map((v) => Math.round(clamp(v, 0, 1) * 255));
      const rowBytes = Math.ceil(w / 8);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const bit = ((input[y * rowBytes + (x >> 3)] ?? 1) >> (7 - (x & 7))) & 1;
          const o = (y * w + x) * 4;
          out[o] = rgb[0];
          out[o + 1] = rgb[1];
          out[o + 2] = rgb[2];
          out[o + 3] = bit === paintBit ? 255 : 0;
        }
      }
      return out;
    }
    const csObj = d.get('ColorSpace') ?? d.get('CS');
    let cs: ColorSpace = csObj !== undefined ? this.colorSpace(csObj, ctx.res) : CS_GRAY;
    if (cs.kind === 'pattern') cs = CS_GRAY;
    const bpc = Math.round(doc.num(d.get('BitsPerComponent') ?? d.get('BPC'), 8));
    if (![1, 2, 4, 8, 16].includes(bpc)) {
      this.warn(`An image with ${bpc} bits per component was skipped.`);
      return null;
    }
    const nc = csComponents(cs);
    const maxV = Math.pow(2, bpc) - 1;
    const defaultDecode: number[] =
      cs.kind === 'indexed'
        ? [0, maxV]
        : cs.kind === 'lab'
          ? [0, 100, ...cs.range.slice(0, 4)]
          : new Array(nc).fill(0).flatMap(() => [0, 1]);
    const dec = decodeArr && decodeArr.length >= 2 * nc ? decodeArr : defaultDecode;
    const plainDecode = dec.every((v, i) => v === defaultDecode[i]);
    const rowBytes = Math.ceil((w * nc * bpc) / 8);
    let data = input;
    if (data.length < rowBytes * h) {
      this.warn('Image data is incomplete; the missing part is shown black.');
      const padded = new Uint8Array(rowBytes * h);
      padded.set(data.subarray(0, Math.min(data.length, padded.length)));
      data = padded;
    }
    if (bpc === 8 && plainDecode && (cs.kind === 'rgb' || cs.kind === 'gray' || cs.kind === 'cmyk')) {
      for (let y = 0; y < h; y++) {
        let ip = y * rowBytes;
        let o = y * w * 4;
        for (let x = 0; x < w; x++, o += 4) {
          if (cs.kind === 'rgb') {
            out[o] = data[ip];
            out[o + 1] = data[ip + 1];
            out[o + 2] = data[ip + 2];
            ip += 3;
          } else if (cs.kind === 'gray') {
            out[o] = out[o + 1] = out[o + 2] = data[ip++];
          } else {
            const k = 255 - data[ip + 3];
            out[o] = Math.round(((255 - data[ip]) * k) / 255);
            out[o + 1] = Math.round(((255 - data[ip + 1]) * k) / 255);
            out[o + 2] = Math.round(((255 - data[ip + 2]) * k) / 255);
            ip += 4;
          }
          out[o + 3] = 255;
        }
      }
    } else if (nc === 1 && bpc <= 8) {
      const lut = new Uint8Array((maxV + 1) * 3);
      for (let s = 0; s <= maxV; s++) {
        const v = dec[0] + (s * (dec[1] - dec[0])) / maxV;
        const rgb = csToRgb(cs, [v]);
        lut[s * 3] = Math.round(clamp(rgb[0], 0, 1) * 255);
        lut[s * 3 + 1] = Math.round(clamp(rgb[1], 0, 1) * 255);
        lut[s * 3 + 2] = Math.round(clamp(rgb[2], 0, 1) * 255);
      }
      for (let y = 0; y < h; y++) {
        const rs = y * rowBytes;
        for (let x = 0; x < w; x++) {
          const s = sampleAt(data, rs, x, bpc);
          const o = (y * w + x) * 4;
          out[o] = lut[s * 3];
          out[o + 1] = lut[s * 3 + 1];
          out[o + 2] = lut[s * 3 + 2];
          out[o + 3] = 255;
        }
      }
    } else {
      const comps = new Array<number>(nc).fill(0);
      for (let y = 0; y < h; y++) {
        const rs = y * rowBytes;
        for (let x = 0; x < w; x++) {
          for (let k = 0; k < nc; k++) {
            const s = sampleAt(data, rs, x * nc + k, bpc);
            comps[k] = dec[2 * k] + (s * (dec[2 * k + 1] - dec[2 * k])) / maxV;
          }
          const rgb = csToRgb(cs, comps);
          const o = (y * w + x) * 4;
          out[o] = Math.round(clamp(rgb[0], 0, 1) * 255);
          out[o + 1] = Math.round(clamp(rgb[1], 0, 1) * 255);
          out[o + 2] = Math.round(clamp(rgb[2], 0, 1) * 255);
          out[o + 3] = 255;
        }
      }
    }
    // Transparency.
    const smask = doc.resolve(d.get('SMask'));
    const mask = doc.resolve(d.get('Mask'));
    if (smask instanceof PdfStream) this.applySoftMask(out, w, h, smask, cs);
    else if (mask instanceof PdfStream) this.applyStencilMask(out, w, h, mask);
    else if (Array.isArray(mask)) {
      const ranges = mask.map((v) => fin(doc.resolve(v)));
      if (ranges.length >= 2 * nc) {
        for (let y = 0; y < h; y++) {
          const rs = y * rowBytes;
          for (let x = 0; x < w; x++) {
            let inside = true;
            for (let k = 0; k < nc && inside; k++) {
              const s = sampleAt(data, rs, x * nc + k, bpc);
              inside = s >= ranges[2 * k] && s <= ranges[2 * k + 1];
            }
            if (inside) out[(y * w + x) * 4 + 3] = 0;
          }
        }
      }
    }
    return out;
  }

  private applySoftMask(out: Uint8Array, w: number, h: number, sm: PdfStream, cs: ColorSpace): void {
    const doc = this.doc;
    const sd = sm.dict;
    const sw = Math.round(doc.num(sd.get('Width')));
    const sh = Math.round(doc.num(sd.get('Height')));
    const bpc = Math.round(doc.num(sd.get('BitsPerComponent'), 8));
    let dec: DecodedStream;
    try {
      dec = doc.decode(sm);
    } catch {
      this.warn('An image transparency mask could not be decoded and was ignored.');
      return;
    }
    if (!(sw > 0 && sh > 0) || dec.jpeg || dec.unsupported || ![1, 2, 4, 8, 16].includes(bpc)) {
      this.warn('An image transparency mask could not be decoded and was ignored.');
      return;
    }
    const decode = doc.nums(sd.get('Decode')) ?? [0, 1];
    const maxV = Math.pow(2, bpc) - 1;
    const rowBytes = Math.ceil((sw * bpc) / 8);
    const matteVals = doc.nums(sd.get('Matte'));
    const matte = matteVals ? csToRgb(cs, matteVals) : null;
    for (let y = 0; y < h; y++) {
      const sy = Math.min(sh - 1, Math.floor((y * sh) / h));
      for (let x = 0; x < w; x++) {
        const sx = Math.min(sw - 1, Math.floor((x * sw) / w));
        const s = sampleAt(dec.data, sy * rowBytes, sx, bpc);
        const a = clamp(decode[0] + (s * (decode[1] - decode[0])) / maxV, 0, 1);
        const o = (y * w + x) * 4;
        out[o + 3] = Math.round(a * 255);
        if (matte && a > 0) {
          for (let c = 0; c < 3; c++) {
            const v = out[o + c] / 255;
            out[o + c] = Math.round(clamp((v - matte[c]) / a + matte[c], 0, 1) * 255);
          }
        }
      }
    }
  }

  private applyStencilMask(out: Uint8Array, w: number, h: number, mk: PdfStream): void {
    const doc = this.doc;
    const md = mk.dict;
    const mw = Math.round(doc.num(md.get('Width')));
    const mh = Math.round(doc.num(md.get('Height')));
    let dec: DecodedStream;
    try {
      dec = doc.decode(mk);
    } catch {
      return;
    }
    if (!(mw > 0 && mh > 0) || dec.jpeg || dec.unsupported) {
      this.warn('An image mask could not be decoded and was ignored.');
      return;
    }
    const decode = doc.nums(md.get('Decode'));
    const maskedBit = decode && decode[0] === 1 ? 0 : 1;
    const rowBytes = Math.ceil(mw / 8);
    for (let y = 0; y < h; y++) {
      const my = Math.min(mh - 1, Math.floor((y * mh) / h));
      for (let x = 0; x < w; x++) {
        const mx = Math.min(mw - 1, Math.floor((x * mw) / w));
        const bit = ((dec.data[my * rowBytes + (mx >> 3)] ?? 0) >> (7 - (mx & 7))) & 1;
        if (bit === maskedBit) out[(y * w + x) * 4 + 3] = 0;
      }
    }
  }

  private inlineImage(lex: Lexer, ctx: StreamCtx): void {
    const parser = new Parser(lex, false);
    const dict = new PdfDict();
    let sawId = false;
    for (let guard = 0; guard < 1000; guard++) {
      const k = parser.parse();
      if (k === T_EOF) return;
      if (k instanceof PdfCmd) {
        if (k.cmd === 'ID') {
          sawId = true;
          break;
        }
        continue;
      }
      if (!(k instanceof PdfName)) continue;
      const v = parser.parse();
      if (v instanceof PdfCmd) {
        if (v.cmd === 'ID') {
          sawId = true;
          break;
        }
        continue;
      }
      dict.map.set(INLINE_KEYS[k.name] ?? k.name, v);
    }
    if (!sawId) return;
    const buf = lex.buf;
    let p = lex.pos;
    if (CHAR_WS[buf[p]]) p++;
    const doc = this.doc;
    const hasFilter = dict.has('Filter');
    let dataEnd = -1;
    let next = -1;
    if (!hasFilter) {
      const w = Math.round(doc.num(dict.get('Width')));
      const h = Math.round(doc.num(dict.get('Height')));
      const isMask = dict.get('ImageMask') === true;
      const bpc = isMask ? 1 : Math.round(doc.num(dict.get('BitsPerComponent'), 8));
      const csObj = dict.get('ColorSpace');
      const nc = isMask ? 1 : csComponents(csObj !== undefined ? this.colorSpace(csObj, ctx.res) : CS_GRAY);
      const len = Math.ceil((w * nc * bpc) / 8) * h;
      let q = p + len;
      while (q < lex.end && CHAR_WS[buf[q]]) q++;
      if (len > 0 && buf[q] === 0x45 && buf[q + 1] === 0x49) {
        dataEnd = p + len;
        next = q + 2;
      }
    }
    if (dataEnd < 0) {
      for (let i = p; i < lex.end - 1; i++) {
        if (buf[i] !== 0x45 || buf[i + 1] !== 0x49) continue;
        if (i > p && !CHAR_WS[buf[i - 1]]) continue;
        if (i + 2 < lex.end && !CHAR_WS[buf[i + 2]] && !CHAR_DELIM[buf[i + 2]]) continue;
        let ok = true;
        for (let k = i + 2; k < Math.min(lex.end, i + 18); k++) {
          const c = buf[k];
          if (c > 0x7f || (c < 0x20 && !CHAR_WS[c])) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        dataEnd = i > p ? i - 1 : i;
        next = i + 2;
        break;
      }
      if (dataEnd < 0) {
        dataEnd = lex.end;
        next = lex.end;
      }
    }
    lex.pos = next;
    this.doImage(new PdfStream(dict, buf.subarray(p, dataEnd)), ctx);
  }

  // -- text --------------------------------------------------------------------------------

  private textMove(tx: number, ty: number): void {
    this.tlm = mul(this.tlm, [1, 0, 0, 1, tx, ty]);
    this.tm = this.tlm;
  }

  private advance(tx: number): void {
    const t = this.tm;
    this.tm = [t[0], t[1], t[2], t[3], t[4] + tx * t[0], t[5] + tx * t[1]];
  }

  private showText(bytes: Uint8Array): void {
    const gs = this.gs;
    if (!gs.font) {
      this.warn('Text without a font was set in Helvetica.');
      gs.font = this.defaultFont ??= fallbackFont();
    }
    const font = gs.font;
    const glyphs = font.decode(bytes);
    if (font.unmapped) {
      this.warn(`Some characters of font "${font.baseFont.replace(SUBSET_PREFIX, '')}" have no Unicode mapping and were imported as "\uFFFD".`);
    }
    const start = this.tm;
    let text = '';
    let tx = 0;
    for (const g of glyphs) {
      text += g.uni;
      tx += (g.width * gs.fontSize + gs.charSpacing + (g.space ? gs.wordSpacing : 0)) * gs.hScale;
    }
    this.advance(tx);
    this.addText(text, start, this.tm);
  }

  private addText(text: string, start: Matrix2D, end: Matrix2D): void {
    const gs = this.gs;
    const mode = gs.renderMode;
    if (mode === 3 || mode === 7) return;
    if (mode >= 4) this.warn('Text used as a clipping path was imported as ordinary text (text clipping is not supported).');
    const strokeOnly = mode === 1 || mode === 5;
    if (strokeOnly) this.warn('Outlined (stroke-only) text was imported as filled text.');
    if (gs.clippedOut) return;
    const paint = strokeOnly ? gs.stroke : gs.fill;
    if (paint.kind === 'none') return;
    const alpha = strokeOnly ? this.strokeAlpha() : this.fillAlpha();
    if (gs.softMask?.ramp) this.rampWarning();
    const container = this.out[this.out.length - 1];
    const r = this.pendingText;
    if (
      r &&
      r.container === container &&
      sameFace(r.font, gs.font) &&
      r.fontSize === gs.fontSize &&
      r.hScale === gs.hScale &&
      r.rise === gs.rise &&
      r.alpha === alpha &&
      samePaint(r.paint, paint) &&
      sameMatrix(r.ctm, gs.ctm) &&
      Math.abs(r.tm[0] - start[0]) < 1e-9 &&
      Math.abs(r.tm[1] - start[1]) < 1e-9 &&
      Math.abs(r.tm[2] - start[2]) < 1e-9 &&
      Math.abs(r.tm[3] - start[3]) < 1e-9
    ) {
      const m = r.endTm;
      const det = m[0] * m[3] - m[1] * m[2];
      if (Math.abs(det) > 1e-12) {
        const ex = start[4] - m[4];
        const ey = start[5] - m[5];
        const u = (m[3] * ex - m[2] * ey) / det;
        const v = (-m[1] * ex + m[0] * ey) / det;
        const fs = Math.abs(r.fontSize) || 1;
        const dx = u / (fs * (Math.abs(r.hScale) || 1));
        const dy = v / fs;
        if (Math.abs(dy) < 0.05 && dx > -0.2 && dx < 1.2) {
          const needsSpace = dx >= 0.2 && !/\s$/.test(r.text) && !/^\s/.test(text);
          r.text += needsSpace ? ` ${text}` : text;
          r.endTm = end;
          return;
        }
      }
    }
    this.flushText();
    if (!text.trim()) return;
    this.pendingText = {
      text,
      tm: start,
      endTm: end,
      ctm: gs.ctm,
      font: gs.font,
      fontSize: gs.fontSize,
      hScale: gs.hScale,
      rise: gs.rise,
      paint,
      alpha,
      container,
    };
  }

  private flushText(): void {
    const r = this.pendingText;
    if (!r) return;
    this.pendingText = null;
    const text = r.text.replace(/\s+$/, '');
    if (!text) return;
    const fs = r.fontSize * (r.font?.emScale ?? 1);
    const G = mul(mul(r.ctm, r.tm), [fs * r.hScale, 0, 0, -fs, 0, r.rise]);
    const s = Math.hypot(G[2], G[3]);
    if (!(s > 1e-9) || !Number.isFinite(s)) return;
    const item: VectorTextItem = { type: 'text', x: 0, y: 0, text, fontSize: s };
    const lin: Matrix2D = [G[0] / s, G[1] / s, G[2] / s, G[3] / s, G[4], G[5]];
    if (Math.abs(lin[0] - 1) < 1e-6 && Math.abs(lin[1]) < 1e-6 && Math.abs(lin[2]) < 1e-6 && Math.abs(lin[3] - 1) < 1e-6) {
      item.x = G[4];
      item.y = G[5];
    } else item.transform = lin;
    if (r.font?.family) item.fontFamily = r.font.family;
    if (r.font?.bold) item.fontWeight = 'bold';
    if (r.font?.italic) item.fontStyle = 'italic';
    const toLocal = item.transform ? invertMatrix2D(item.transform) : null;
    item.fill = this.makePaint(r.paint, toLocal) ?? { type: 'solid', color: rgbHex(this.paintColor(r.paint)) };
    if (r.alpha < 1) item.fillOpacity = r.alpha;
    r.container.push(item);
  }
}

// ---------------------------------------------------------------------------------------------
// Post-processing: collapse redundant groups, merge gradient fills into their clip, rounding
// ---------------------------------------------------------------------------------------------

/** `tight`: realistic text extents (page-overflow test); otherwise generous (clip removal). */
function itemBounds(it: VectorItem, tight = false): Box | null {
  switch (it.type) {
    case 'path': {
      const cmds = it.transform ? transformCommands(it.commands, it.transform) : it.commands;
      const b = commandsBounds(cmds);
      if (!b) return null;
      if (!it.stroke) return b;
      const s = it.stroke;
      const t = it.transform;
      const stretch = t ? Math.sqrt(t[0] * t[0] + t[1] * t[1] + t[2] * t[2] + t[3] * t[3]) : 1;
      const join = s.lineJoin ?? 'miter';
      const factor = Math.max(join === 'miter' ? Math.min(s.miterLimit ?? 10, 10) : 1, s.lineCap === 'square' ? Math.SQRT2 : 1);
      const hw = (s.width / 2) * stretch * factor;
      return [b[0] - hw, b[1] - hw, b[2] + hw, b[3] + hw];
    }
    case 'text': {
      const fsz = it.fontSize;
      const w = tight ? fsz * it.text.length * 0.55 : fsz * (Math.max(1, it.text.length) * 0.75 + 1);
      const [left, top, bottom] = tight ? [0, 0.75, 0.2] : [0.3, 1.3, 0.5];
      const corners: [number, number][] = [
        [it.x - fsz * left, it.y - fsz * top],
        [it.x + w, it.y - fsz * top],
        [it.x + w, it.y + fsz * bottom],
        [it.x - fsz * left, it.y + fsz * bottom],
      ];
      const t = it.transform;
      return boundsOfPoints(t ? corners.map(([x, y]) => tf(t, x, y)) : corners);
    }
    case 'image': {
      const corners = boxCorners([it.x, it.y, it.x + it.width, it.y + it.height]);
      const t = it.transform;
      return boundsOfPoints(t ? corners.map(([x, y]) => tf(t, x, y)) : corners);
    }
    case 'group': {
      let b = contentBounds(it.items, tight);
      if (b && it.clip) {
        const cc = it.clip.transform ? transformCommands(it.clip.commands, it.clip.transform) : it.clip.commands;
        const cb = commandsBounds(cc);
        b = cb ? intersectBox(b, cb) : null;
      }
      const t = it.transform;
      if (b && t) b = boundsOfPoints(boxCorners(b).map(([x, y]) => tf(t, x, y)));
      return b;
    }
  }
}

function contentBounds(items: readonly VectorItem[], tight = false): Box | null {
  let b: Box | null = null;
  for (const it of items) b = unionBox(b, itemBounds(it, tight));
  return b;
}

function clipsEqual(a: VectorClip, b: VectorClip): boolean {
  return (
    (a.fillRule ?? 'nonzero') === (b.fillRule ?? 'nonzero') &&
    !a.transform &&
    !b.transform &&
    JSON.stringify(a.commands) === JSON.stringify(b.commands)
  );
}

function isPlainClipGroup(it: VectorItem): it is VectorGroupItem & { clip: VectorClip } {
  return it.type === 'group' && it.clip !== undefined && !it.transform && it.opacity === undefined;
}

function optimizeItems(items: VectorItem[], shadingFills: WeakSet<VectorItem>): VectorItem[] {
  const out: VectorItem[] = [];
  const push = (it: VectorItem): void => {
    const last = out[out.length - 1];
    if (last && isPlainClipGroup(last) && isPlainClipGroup(it) && clipsEqual(last.clip, it.clip)) {
      pushAll(last.items, it.items);
      return;
    }
    out.push(it);
  };
  for (const it of items) {
    if (it.type !== 'group') {
      push(it);
      continue;
    }
    it.items = optimizeItems(it.items, shadingFills);
    if (it.items.length === 0) continue;
    if (it.clip && !it.transform && !it.clip.transform) {
      const only = it.items.length === 1 ? it.items[0] : null;
      const coversClip = (p: VectorPathItem): boolean => {
        if (shadingFills.has(p)) return true;
        const r = rectOf(p.commands);
        const cb = r ? commandsBounds(it.clip!.commands) : null;
        return r !== null && cb !== null && boxContains(r, cb, 1e-6);
      };
      if (only && only.type === 'path' && !only.transform && !only.stroke && only.fill && it.opacity === undefined && coversClip(only)) {
        // A fill covering the whole clip region (`sh`, Skia pattern cells…): the clip outline itself
        // becomes the filled path.
        const merged: VectorPathItem = { type: 'path', commands: it.clip.commands, fill: only.fill ?? null, stroke: null };
        if (it.clip.fillRule === 'evenodd') merged.fillRule = 'evenodd';
        if (only.fillOpacity !== undefined) merged.fillOpacity = only.fillOpacity;
        push(merged);
        continue;
      }
      const rect = rectOf(it.clip.commands);
      if (rect) {
        const b = contentBounds(it.items);
        if (!b || boxContains(rect, b, 1e-4)) delete it.clip;
      }
    }
    if (!it.clip && !it.transform && it.opacity === undefined) {
      for (const child of it.items) push(child);
      continue;
    }
    push(it);
  }
  return out;
}

const rn = (v: number): number => (Math.abs(v) < 1e-9 ? 0 : Number(v.toPrecision(10)));

function roundMatrix(m: Matrix2D): Matrix2D {
  return [rn(m[0]), rn(m[1]), rn(m[2]), rn(m[3]), rn(m[4]), rn(m[5])];
}

function roundCommands(cmds: PathCommand[]): PathCommand[] {
  return cmds.map((c): PathCommand => {
    switch (c.op) {
      case 'M':
        return { op: 'M', x: rn(c.x), y: rn(c.y) };
      case 'L':
        return { op: 'L', x: rn(c.x), y: rn(c.y) };
      case 'C':
        return { op: 'C', x1: rn(c.x1), y1: rn(c.y1), x2: rn(c.x2), y2: rn(c.y2), x: rn(c.x), y: rn(c.y) };
      case 'Q':
        return { op: 'Q', x1: rn(c.x1), y1: rn(c.y1), x: rn(c.x), y: rn(c.y) };
      default:
        return { op: 'Z' };
    }
  });
}

function roundPaint(p: VectorPaint | null | undefined): void {
  if (!p || p.type === 'solid') return;
  for (const s of p.stops) s.offset = rn(clamp(s.offset, 0, 1));
  if (p.transform) p.transform = roundMatrix(p.transform);
  if (p.type === 'linear') {
    p.x1 = rn(p.x1);
    p.y1 = rn(p.y1);
    p.x2 = rn(p.x2);
    p.y2 = rn(p.y2);
  } else {
    p.cx = rn(p.cx);
    p.cy = rn(p.cy);
    p.r = rn(p.r);
    if (p.fx !== undefined) p.fx = rn(p.fx);
    if (p.fy !== undefined) p.fy = rn(p.fy);
  }
}

function roundItems(items: VectorItem[]): void {
  for (const it of items) {
    if (it.transform) it.transform = roundMatrix(it.transform);
    if (it.opacity !== undefined) it.opacity = rn(it.opacity);
    switch (it.type) {
      case 'path':
        it.commands = roundCommands(it.commands);
        roundPaint(it.fill);
        if (it.fillOpacity !== undefined) it.fillOpacity = rn(it.fillOpacity);
        if (it.stroke) {
          const s = it.stroke;
          roundPaint(s.paint);
          s.width = rn(s.width);
          if (s.opacity !== undefined) s.opacity = rn(s.opacity);
          if (s.miterLimit !== undefined) s.miterLimit = rn(s.miterLimit);
          if (s.dash) s.dash = s.dash.map(rn);
          if (s.dashOffset !== undefined) s.dashOffset = rn(s.dashOffset);
        }
        break;
      case 'text':
        it.x = rn(it.x);
        it.y = rn(it.y);
        it.fontSize = rn(it.fontSize);
        roundPaint(it.fill);
        if (it.fillOpacity !== undefined) it.fillOpacity = rn(it.fillOpacity);
        break;
      case 'image':
        it.x = rn(it.x);
        it.y = rn(it.y);
        it.width = rn(it.width);
        it.height = rn(it.height);
        break;
      case 'group':
        if (it.clip) it.clip.commands = roundCommands(it.clip.commands);
        roundItems(it.items);
        break;
    }
  }
}

function findText(items: readonly VectorItem[], re: RegExp): boolean {
  for (const it of items) {
    if (it.type === 'text' && re.test(it.text)) return true;
    if (it.type === 'group' && findText(it.items, re)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Pages & metadata
// ---------------------------------------------------------------------------------------------

interface PageInfo {
  dict: PdfDict;
  resources: PdfDict | null;
  mediaBox: number[] | null;
  cropBox: number[] | null;
  rotate: number;
  userUnit: number;
}

function collectPages(doc: PdfDocument, catalog: PdfDict): PageInfo[] {
  const out: PageInfo[] = [];
  const seen = new Set<PdfDict>();
  interface Inherited {
    res: PdfDict | null;
    media: number[] | null;
    crop: number[] | null;
    rotate: number;
  }
  const leaf = (d: PdfDict, inh: Inherited): PageInfo => ({
    dict: d,
    resources: doc.dict(d.get('Resources')) ?? inh.res,
    mediaBox: doc.nums(d.get('MediaBox')) ?? inh.media,
    cropBox: doc.nums(d.get('CropBox')) ?? inh.crop,
    rotate: d.has('Rotate') ? doc.num(d.get('Rotate')) : inh.rotate,
    userUnit: doc.num(d.get('UserUnit'), 1) || 1,
  });
  const walk = (node: PdfObj | undefined, inh: Inherited, depth: number): void => {
    if (depth > 64 || out.length >= 100_000) return;
    const d = doc.dict(node);
    if (!d || seen.has(d)) return;
    seen.add(d);
    const kids = doc.arr(d.get('Kids'));
    if (kids && doc.name(d.get('Type')) !== 'Page') {
      const next: Inherited = {
        res: doc.dict(d.get('Resources')) ?? inh.res,
        media: doc.nums(d.get('MediaBox')) ?? inh.media,
        crop: doc.nums(d.get('CropBox')) ?? inh.crop,
        rotate: d.has('Rotate') ? doc.num(d.get('Rotate')) : inh.rotate,
      };
      for (const k of kids) walk(k, next, depth + 1);
      return;
    }
    out.push(leaf(d, inh));
  };
  const none: Inherited = { res: null, media: null, crop: null, rotate: 0 };
  walk(catalog.get('Pages'), none, 0);
  if (out.length === 0) {
    // Damaged page tree: fall back to every page object in the file.
    for (const num of doc.objectNumbers().sort((a, b) => a - b)) {
      const o = doc.getObj(num);
      if (o instanceof PdfDict && isName(o.get('Type'), 'Page')) out.push(leaf(o, none));
      if (out.length >= 10_000) break;
    }
  }
  return out;
}

function pageContent(doc: PdfDocument, page: PdfDict, warn: Warn): Uint8Array {
  const c = doc.resolve(page.get('Contents'));
  const streams: PdfStream[] = [];
  if (c instanceof PdfStream) streams.push(c);
  else if (Array.isArray(c)) {
    for (const x of c) {
      const s = doc.resolve(x);
      if (s instanceof PdfStream) streams.push(s);
    }
  }
  const parts: Uint8Array[] = [];
  for (const s of streams) {
    try {
      const d = doc.decode(s);
      if (d.unsupported || d.jpeg) {
        warn('Part of the page content uses an unsupported compression and was skipped.');
        continue;
      }
      parts.push(d.data, Uint8Array.of(0x0a));
    } catch {
      warn('Part of the page content could not be decoded and was skipped.');
    }
  }
  return concatBytes(parts);
}

function normBox(b: number[] | null): Box | null {
  if (!b || b.length < 4 || !b.slice(0, 4).every(Number.isFinite)) return null;
  const r: Box = [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])];
  return r[2] - r[0] > 0 && r[3] - r[1] > 0 ? r : null;
}

const KNOWN_APPS: RegExp[] = [
  /Adobe Illustrator[^()\n\r;]*/i,
  /Inkscape[^()\n\r;]*/i,
  /\bCanvas\b[^()\n\r;]*/,
  /BioRender[^()\n\r;]*/i,
  /CorelDRAW[^()\n\r;]*/i,
  /Affinity (?:Designer|Publisher|Photo)[^()\n\r;]*/i,
  /GraphPad Prism[^()\n\r;]*/i,
  /SigCurve[^()\n\r;]*/i,
  /Adobe InDesign[^()\n\r;]*/i,
  /Adobe Photoshop[^()\n\r;]*/i,
  /OmniGraffle[^()\n\r;]*/i,
  /Microsoft[^()\n\r;]*PowerPoint[^()\n\r;]*/i,
  /Keynote[^()\n\r;]*/i,
  /matplotlib[^()\n\r;]*/i,
];

function tidyAppName(s: string): string {
  return s
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[\s,;:–-]*(https?:\/\/|www\.)\S*/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s:;,-]+$/, '')
    .trim()
    .slice(0, 80);
}

const PLACEHOLDER_APP = /^\(?\s*(anonymous|unspecified|unknown|untitled|none|null)?\s*\)?$/i;

function detectSourceApp(doc: PdfDocument, catalog: PdfDict): string | undefined {
  const info = doc.dict(doc.trailer.get('Info'));
  const creator = info ? pdfTextString(doc.resolve(info.get('Creator'))) : undefined;
  const producer = info ? pdfTextString(doc.resolve(info.get('Producer'))) : undefined;
  let tool: string | undefined;
  const meta = doc.resolve(catalog.get('Metadata'));
  if (meta instanceof PdfStream) {
    try {
      const d = doc.decode(meta);
      if (!d.unsupported && !d.jpeg) {
        const text = utf8(d.data.subarray(0, 262_144));
        const m = /<xmp:CreatorTool>([^<]*)<\/xmp:CreatorTool>/.exec(text) ?? /xmp:CreatorTool\s*=\s*"([^"]*)"/.exec(text);
        if (m) tool = m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      }
    } catch {
      // metadata is optional
    }
  }
  const candidates = [creator, tool, producer].filter((s): s is string => typeof s === 'string' && !PLACEHOLDER_APP.test(s.trim()));
  for (const re of KNOWN_APPS) {
    for (const c of candidates) {
      const m = re.exec(c);
      if (m) return tidyAppName(m[0]);
    }
  }
  return candidates.length > 0 ? tidyAppName(candidates[0]) : undefined;
}

// ---------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------

const PDF_MAGIC = ascii('%PDF-');

/**
 * Import one page of a PDF (or of an Illustrator `.ai` file saved with PDF compatibility) as a
 * vector drawing. Throws `VectorImportError` for files that cannot be read (encrypted, damaged,
 * not a PDF, Illustrator files saved without PDF content, page index out of range).
 */
export function importPdfAsVectorDrawing(bytes: Uint8Array, options: PdfVectorImportOptions = {}): ImportedVector {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('importPdfAsVectorDrawing expects the file bytes as a Uint8Array.');
  const header = indexOfBytes(bytes, PDF_MAGIC, 0, Math.min(bytes.length, 1029));
  if (header < 0) {
    if (isEpsLike(bytes)) return importEpsAsVectorDrawing(bytes);
    throw new VectorImportError('not-pdf', 'This file is not a PDF: it has no "%PDF-" header.');
  }
  const warnings: string[] = [];
  const seen = new Set<string>();
  const warn: Warn = (m) => {
    if (!seen.has(m) && warnings.length < 100) {
      seen.add(m);
      warnings.push(m);
    }
  };
  let doc: PdfDocument;
  try {
    doc = new PdfDocument(bytes, header, warn);
  } catch (e) {
    if (e instanceof VectorImportError) throw e;
    throw new VectorImportError('corrupt', 'The PDF is damaged and could not be read.');
  }
  if (doc.trailer.has('Encrypt') && doc.resolve(doc.trailer.get('Encrypt')) !== null) {
    throw new VectorImportError(
      'encrypted',
      'This PDF is password-protected or encrypted (security settings), so its drawing cannot be read. ' +
        'In the program that made it, save or export a copy without a password or security restrictions, then import that copy.',
    );
  }
  const catalog = doc.dict(doc.trailer.get('Root'));
  if (!catalog) throw new VectorImportError('corrupt', 'The PDF is damaged: its document catalog could not be read.');
  const pages = collectPages(doc, catalog);
  if (pages.length === 0) throw new VectorImportError('corrupt', 'The PDF contains no pages.');
  const index = options.page ?? 0;
  if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
    throw new VectorImportError(
      'page-out-of-range',
      `Page ${Number.isFinite(index) ? index + 1 : index} does not exist: the PDF has ${pages.length} page${pages.length === 1 ? '' : 's'}.`,
    );
  }
  const page = pages[index];
  const media = normBox(page.mediaBox) ?? ([0, 0, 612, 792] as Box);
  const crop = normBox(page.cropBox);
  const box = (crop ? intersectBox(crop, media) : null) ?? media;
  const [bx0, by0, bx1, by1] = box;
  const w = bx1 - bx0;
  const h = by1 - by0;
  let rot = 0;
  if (Number.isFinite(page.rotate) && page.rotate % 90 === 0) rot = ((page.rotate % 360) + 360) % 360;
  else if (page.rotate) warn(`The page rotation (${page.rotate}°) is not a multiple of 90° and was ignored.`);
  const flip: Matrix2D = [1, 0, 0, -1, -bx0, by1];
  let R: Matrix2D = IDENTITY;
  let vbW = w;
  let vbH = h;
  if (rot === 90) {
    R = [0, 1, -1, 0, h, 0];
    vbW = h;
    vbH = w;
  } else if (rot === 180) R = [-1, 0, 0, -1, w, h];
  else if (rot === 270) {
    R = [0, -1, 1, 0, 0, w];
    vbW = h;
    vbH = w;
  }
  const base = mul(R, flip);
  const pageBox: Box = [0, 0, vbW, vbH];

  const interp = new Interpreter(doc, warn, base, pageBox);
  interp.runPage(pageContent(doc, page.dict, warn), page.resources);

  // Optional content: everything is drawn, including layers hidden by default.
  const ocp = doc.dict(catalog.get('OCProperties'));
  const ocd = ocp ? doc.dict(ocp.get('D')) : null;
  const off = ocd ? doc.arr(ocd.get('OFF')) : null;
  if (off && off.length > 0) {
    const names = off
      .map((r) => pdfTextString(doc.resolve(doc.dict(r)?.get('Name'))))
      .filter((s): s is string => Boolean(s));
    warn(`Layers that are hidden by default in the PDF were included${names.length ? ` (${names.slice(0, 8).join(', ')})` : ''}.`);
  }

  let items = optimizeItems(interp.root, interp.shadingFills);
  const cb = contentBounds(items, true);
  if (cb && !boxContains(pageBox, cb, 0.5)) {
    // Artwork extends past the page edge: keep the page crop.
    items = [{ type: 'group', items, clip: { commands: rectCommands(pageBox) } }];
  }
  roundItems(items);
  if (findText(items, /saved without PDF Content/i)) {
    throw new VectorImportError(
      'no-pdf-content',
      'This Illustrator file was saved without PDF content, so it holds no drawing that other programs can read. ' +
        'In Illustrator, use File › Save As… with "Create PDF Compatible File" turned on (or save as PDF), then import it again.',
    );
  }
  if (items.length === 0) warn('The page is empty: there was nothing to import.');
  const uu = page.userUnit > 0 ? page.userUnit : 1;
  const drawing: VectorDrawing = {
    viewBox: { x: 0, y: 0, width: rn(vbW), height: rn(vbH) },
    intrinsicWidthMm: rn((vbW * uu * 25.4) / 72),
    intrinsicHeightMm: rn((vbH * uu * 25.4) / 72),
    items,
    warnings,
  };
  const app = detectSourceApp(doc, catalog);
  if (app) drawing.sourceApp = app;
  return { drawing, pageCount: pages.length };
}

// ---------------------------------------------------------------------------------------------
// EPS
// ---------------------------------------------------------------------------------------------

function isDosEps(b: Uint8Array): boolean {
  return b.length >= 30 && b[0] === 0xc5 && b[1] === 0xd0 && b[2] === 0xd3 && b[3] === 0xc6;
}

function u32le(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function isEpsLike(b: Uint8Array): boolean {
  return isDosEps(b) || matchAt(b, 0, '%!PS') || (b.length > 3 && b[0] === 0xef && matchAt(b, 3, '%!PS'));
}

/** The PostScript section of an EPS (the whole input unless it has a DOS EPS binary header). */
function epsPostScript(b: Uint8Array): Uint8Array {
  if (!isDosEps(b)) return b;
  const off = u32le(b, 4);
  const len = u32le(b, 8);
  if (off < 30 || len === 0 || off + len > b.length) {
    throw new VectorImportError('corrupt', 'The EPS file is damaged (its binary header points outside the file).');
  }
  return b.subarray(off, off + len);
}

/**
 * The TIFF preview stored in a DOS EPS binary header, or null. It is a low-resolution raster
 * stand-in; offer it to the user explicitly, never substitute it silently for the vector artwork.
 */
export function extractEpsPreviewTiff(bytes: Uint8Array): Uint8Array | null {
  if (!isDosEps(bytes)) return null;
  const off = u32le(bytes, 20);
  const len = u32le(bytes, 24);
  if (off === 0 || len < 8 || off + len > bytes.length) return null;
  const tiff = bytes.slice(off, off + len);
  const le = tiff[0] === 0x49 && tiff[1] === 0x49 && tiff[2] === 42 && tiff[3] === 0;
  const be = tiff[0] === 0x4d && tiff[1] === 0x4d && tiff[2] === 0 && tiff[3] === 42;
  return le || be ? tiff : null;
}

/**
 * EPS import. PostScript cannot be interpreted here, so this only succeeds when the EPS carries a
 * PDF version of the artwork (some Illustrator / Canvas exports embed one); otherwise it throws a
 * `VectorImportError` ('eps-unsupported') telling the user to save the figure as PDF or SVG.
 */
export function importEpsAsVectorDrawing(bytes: Uint8Array): ImportedVector {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('importEpsAsVectorDrawing expects the file bytes as a Uint8Array.');
  if (!isEpsLike(bytes)) {
    if (indexOfBytes(bytes, PDF_MAGIC, 0, Math.min(bytes.length, 1029)) >= 0) return importPdfAsVectorDrawing(bytes);
    throw new VectorImportError('not-pdf', 'This file is not an EPS (PostScript) file.');
  }
  const ps = epsPostScript(bytes);
  const pdfAt = indexOfBytes(ps, PDF_MAGIC);
  if (pdfAt >= 0) {
    const sx = lastIndexOfBytes(ps, KW_STARTXREF);
    const eof = sx > pdfAt ? indexOfBytes(ps, ascii('%%EOF'), sx) : -1;
    const end = eof >= 0 ? eof + 5 : ps.length;
    try {
      const r = importPdfAsVectorDrawing(ps.slice(pdfAt, end));
      r.drawing.warnings.unshift('Imported the PDF version of the artwork embedded in this EPS file.');
      return r;
    } catch (e) {
      if (e instanceof VectorImportError && e.code === 'encrypted') throw e;
      // fall through to the generic EPS message
    }
  }
  const hasPreview = extractEpsPreviewTiff(bytes) !== null;
  throw new VectorImportError(
    'eps-unsupported',
    'EPS import is limited: this EPS file describes its drawing in PostScript, which Panelwise cannot convert into ' +
      'editable vector graphics. In the program that made it (Illustrator, Canvas X, Inkscape, BioRender…), save or ' +
      'export the figure as PDF (or SVG) and import that file instead.' +
      (hasPreview ? ' The file also contains a low-resolution TIFF preview that can be placed as a picture (not vector).' : ''),
  );
}
