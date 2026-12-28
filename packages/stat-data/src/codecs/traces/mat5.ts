/**
 * MATLAB Level 5 MAT-file reader (the format of `.mat` files saved with -v6 / -v7 and of
 * MATLAB `.fig` files), plus a minimal writer used by tests.
 *
 * Reads numeric arrays (every integer and float class, real part), logical, char, cell,
 * struct and object arrays, in either byte order, with or without zlib compression.
 * Sparse arrays, function handles and opaque (MCOS) objects are returned as `unsupported`,
 * so the rest of the file can still be read. HDF5-based v7.3 files are rejected with a
 * clear message.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { zlibSync } from 'fflate';
import { inflateCapped, UnpacksTooLargeError } from '../capped-inflate.js';
import { maxOfAll } from '@sigcurve/stat-core';

export type MatValue =
  | { type: 'numeric'; className: string; dims: number[]; data: Float64Array; logical?: boolean }
  | { type: 'char'; dims: number[]; text: string }
  | { type: 'cell'; dims: number[]; items: MatValue[] }
  | { type: 'struct'; dims: number[]; fields: string[]; items: Array<Record<string, MatValue>>; className?: string }
  | { type: 'empty' }
  | { type: 'unsupported'; className: string };

export interface MatFile {
  header: string;
  variables: Record<string, MatValue>;
}

// Data types (mi*) and array classes (mx*), MAT-file format reference.
/** The most one compressed variable may unpack to. (A version 5 file cannot hold a variable of 2 GB or more.) */
const MAX_MAT_VARIABLE_BYTES = 1024 * 1024 * 1024;

const MI = { INT8: 1, UINT8: 2, INT16: 3, UINT16: 4, INT32: 5, UINT32: 6, SINGLE: 7, DOUBLE: 9, INT64: 12, UINT64: 13, MATRIX: 14, COMPRESSED: 15, UTF8: 16, UTF16: 17, UTF32: 18 } as const;
const MX_CLASS: Record<number, string> = {
  1: 'cell', 2: 'struct', 3: 'object', 4: 'char', 5: 'sparse', 6: 'double', 7: 'single', 8: 'int8', 9: 'uint8',
  10: 'int16', 11: 'uint16', 12: 'int32', 13: 'uint32', 14: 'int64', 15: 'uint64', 16: 'function', 17: 'opaque',
};

/** True for a Level 5 MAT-file (including `.fig`), false for v7.3 (HDF5) and anything else. */
export function isMat5File(bytes: Uint8Array): boolean {
  if (bytes.length < 128) return false;
  const head = String.fromCharCode(...bytes.subarray(0, 10));
  const endian = String.fromCharCode(bytes[126]!, bytes[127]!);
  return head.startsWith('MATLAB 5.0') || (head.startsWith('MATLAB') && (endian === 'IM' || endian === 'MI') && !isMat73(bytes));
}

function isMat73(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, Math.min(116, bytes.length)));
  return /MATLAB 7\.3/.test(head);
}

interface Element {
  type: number;
  /** View on the element's data (already inflated for compressed elements). */
  data: Uint8Array;
  /** Offset just past this element, in the buffer it was read from. */
  next: number;
}

class Reader {
  constructor(private readonly le: boolean) {}

  view(b: Uint8Array): DataView {
    return new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  /** Read the data element starting at `pos` in `buf`. */
  element(buf: Uint8Array, pos: number, topLevel = false): Element | null {
    if (pos + 8 > buf.length) return null;
    const dv = this.view(buf);
    const first = dv.getUint32(pos, this.le);
    // Small data element: type in the low 16 bits, size in the high 16 bits, data in the next 4 bytes.
    const smallSize = first >>> 16;
    if (smallSize !== 0) {
      const type = first & 0xffff;
      return { type, data: buf.subarray(pos + 4, pos + 4 + Math.min(4, smallSize)), next: pos + 8 };
    }
    const type = first;
    const size = dv.getUint32(pos + 4, this.le);
    const start = pos + 8;
    const end = Math.min(buf.length, start + size);
    if (type === MI.COMPRESSED) {
      let inflated: Uint8Array;
      try {
        inflated = inflateCapped(buf.subarray(start, end), 'zlib', MAX_MAT_VARIABLE_BYTES);
      } catch (err) {
        if (err instanceof UnpacksTooLargeError) {
          throw new Error('A variable in this MATLAB file unpacks to more than 1 GB, which is more than can be read here.');
        }
        throw err;
      }
      const inner = this.element(inflated, 0);
      // Compressed elements are not padded.
      return inner ? { type: inner.type, data: inner.data, next: end } : null;
    }
    const padded = topLevel && type === MI.MATRIX ? start + size : start + Math.ceil(size / 8) * 8;
    return { type, data: buf.subarray(start, end), next: Math.min(buf.length, padded) };
  }

  /** Numbers of a numeric data element, converted to float64. */
  numbers(el: Element): Float64Array {
    const dv = this.view(el.data);
    const n = el.data.length;
    const le = this.le;
    const read = (size: number, get: (o: number) => number) => {
      const out = new Float64Array(Math.floor(n / size));
      for (let i = 0; i < out.length; i++) out[i] = get(i * size);
      return out;
    };
    switch (el.type) {
      case MI.INT8: return read(1, (o) => dv.getInt8(o));
      case MI.UINT8: case MI.UTF8: return read(1, (o) => dv.getUint8(o));
      case MI.INT16: return read(2, (o) => dv.getInt16(o, le));
      case MI.UINT16: case MI.UTF16: return read(2, (o) => dv.getUint16(o, le));
      case MI.INT32: return read(4, (o) => dv.getInt32(o, le));
      case MI.UINT32: case MI.UTF32: return read(4, (o) => dv.getUint32(o, le));
      case MI.SINGLE: return read(4, (o) => dv.getFloat32(o, le));
      case MI.DOUBLE: return read(8, (o) => dv.getFloat64(o, le));
      case MI.INT64: return read(8, (o) => Number(dv.getBigInt64(o, le)));
      case MI.UINT64: return read(8, (o) => Number(dv.getBigUint64(o, le)));
      default: return new Float64Array(0);
    }
  }

  text(el: Element): string {
    if (el.type === MI.UTF8 || el.type === MI.INT8 || el.type === MI.UINT8) {
      return new TextDecoder('utf-8').decode(el.data);
    }
    return textFromCodePoints(this.numbers(el));
  }

  /** Parse an miMATRIX element's data into a value; returns its name too. */
  matrix(data: Uint8Array): { name: string; value: MatValue } {
    if (data.length === 0) return { name: '', value: { type: 'empty' } };
    let pos = 0;
    const flagsEl = this.element(data, pos);
    if (!flagsEl) return { name: '', value: { type: 'empty' } };
    pos = flagsEl.next;
    const flags = this.view(flagsEl.data).getUint32(0, this.le);
    const classId = flags & 0xff;
    const isLogical = (flags & 0x0200) !== 0;
    const className = MX_CLASS[classId] ?? `class ${classId}`;
    if (classId === 17 || classId === 16) {
      // Opaque (MCOS) objects and function handles: not readable here.
      return { name: this.nameAt(data, pos), value: { type: 'unsupported', className } };
    }
    const dimsEl = this.element(data, pos);
    if (!dimsEl) return { name: '', value: { type: 'empty' } };
    pos = dimsEl.next;
    const dims = Array.from(this.numbers(dimsEl));
    const nameEl = this.element(data, pos);
    if (!nameEl) return { name: '', value: { type: 'empty' } };
    pos = nameEl.next;
    const name = this.text(nameEl);
    const count = dims.reduce((a, b) => a * b, 1);

    switch (className) {
      case 'cell': {
        const items: MatValue[] = [];
        for (let i = 0; i < count; i++) {
          const el = this.element(data, pos);
          if (!el) break;
          pos = el.next;
          items.push(el.type === MI.MATRIX ? this.matrix(el.data).value : { type: 'empty' });
        }
        return { name, value: { type: 'cell', dims, items } };
      }
      case 'struct':
      case 'object': {
        let objectClass: string | undefined;
        if (className === 'object') {
          const cn = this.element(data, pos);
          if (!cn) return { name, value: { type: 'empty' } };
          pos = cn.next;
          objectClass = this.text(cn);
        }
        const lenEl = this.element(data, pos);
        if (!lenEl) return { name, value: { type: 'empty' } };
        pos = lenEl.next;
        const fieldLen = this.view(lenEl.data).getInt32(0, this.le);
        const namesEl = this.element(data, pos);
        if (!namesEl) return { name, value: { type: 'empty' } };
        pos = namesEl.next;
        const fields: string[] = [];
        for (let o = 0; fieldLen > 0 && o + fieldLen <= namesEl.data.length; o += fieldLen) {
          const raw = namesEl.data.subarray(o, o + fieldLen);
          const z = raw.indexOf(0);
          fields.push(new TextDecoder().decode(z >= 0 ? raw.subarray(0, z) : raw));
        }
        const items: Array<Record<string, MatValue>> = [];
        for (let i = 0; i < count; i++) {
          const rec: Record<string, MatValue> = {};
          for (const f of fields) {
            const el = this.element(data, pos);
            if (!el) break;
            pos = el.next;
            rec[f] = el.type === MI.MATRIX ? this.matrix(el.data).value : { type: 'empty' };
          }
          items.push(rec);
        }
        return { name, value: { type: 'struct', dims, fields, items, ...(objectClass ? { className: objectClass } : {}) } };
      }
      case 'char': {
        const el = this.element(data, pos);
        if (!el) return { name, value: { type: 'char', dims, text: '' } };
        const codes = el.type === MI.UTF8 ? Array.from(new TextDecoder().decode(el.data), (c) => c.codePointAt(0)!) : Array.from(this.numbers(el));
        return { name, value: { type: 'char', dims, text: charMatrixText(codes, dims) } };
      }
      case 'sparse':
        return { name, value: { type: 'unsupported', className } };
      default: {
        const el = this.element(data, pos);
        const values = el ? this.numbers(el) : new Float64Array(0);
        return { name, value: { type: 'numeric', className, dims, data: values, ...(isLogical ? { logical: true } : {}) } };
      }
    }
  }

  private nameAt(data: Uint8Array, pos: number): string {
    try {
      const el = this.element(data, pos);
      return el ? this.text(el) : '';
    } catch {
      return '';
    }
  }
}

/** How many code points one `String.fromCodePoint` call is given. */
const CODE_POINT_CHUNK = 8192;

/**
 * Text from its code points, built piece by piece: handing a long text to one call as separate
 * arguments overflows the call stack, and the variable was then lost.
 */
function textFromCodePoints(codes: ArrayLike<number>): string {
  let out = '';
  for (let i = 0; i < codes.length; i += CODE_POINT_CHUNK) {
    out += String.fromCodePoint(...Array.prototype.slice.call(codes, i, i + CODE_POINT_CHUNK));
  }
  return out;
}

/** Char arrays are stored column-major; rows become lines. */
function charMatrixText(codes: number[], dims: number[]): string {
  const rows = dims[0] ?? 1;
  const cols = codes.length / Math.max(1, rows);
  if (rows <= 1) return textFromCodePoints(codes).replace(/\0+$/, '');
  const lines: string[] = [];
  for (let r = 0; r < rows; r++) {
    let s = '';
    for (let c = 0; c < cols; c++) s += String.fromCodePoint(codes[c * rows + r] ?? 32);
    lines.push(s.trimEnd());
  }
  return lines.join('\n');
}

/** Parse a Level 5 MAT-file (`.mat` saved with -v6 or -v7, or a `.fig`). */
export function parseMat5(bytes: Uint8Array): MatFile {
  if (isMat73(bytes)) {
    throw new Error('This is a MATLAB v7.3 (HDF5) file, which cannot be read here. In MATLAB, save it again with the -v7 option.');
  }
  if (bytes.length < 128) throw new Error('Not a MATLAB file (too short)');
  const endian = String.fromCharCode(bytes[126]!, bytes[127]!);
  if (endian !== 'IM' && endian !== 'MI') throw new Error('Not a MATLAB 5 file');
  const le = endian === 'IM';
  const header = new TextDecoder().decode(bytes.subarray(0, 116)).replace(/[\0 ]+$/, '');
  const r = new Reader(le);
  const variables: Record<string, MatValue> = {};
  let pos = 128;
  while (pos + 8 <= bytes.length) {
    let el: Element | null;
    try {
      el = r.element(bytes, pos, true);
    } catch {
      break;
    }
    if (!el || el.next <= pos) break;
    pos = el.next;
    if (el.type !== MI.MATRIX) continue;
    try {
      const { name, value } = r.matrix(el.data);
      if (name) variables[name] = value;
    } catch {
      // Skip a variable that cannot be read and keep going.
    }
  }
  return { header, variables };
}

// ---------------------------------------------------------------------------
// Helpers for reading values
// ---------------------------------------------------------------------------

export function matText(v: MatValue | undefined): string | undefined {
  if (!v) return undefined;
  if (v.type === 'char') return v.text;
  if (v.type === 'cell') {
    const parts = v.items.map((i) => matText(i)).filter((s): s is string => s !== undefined);
    return parts.length ? parts.join('\n') : undefined;
  }
  return undefined;
}

export function matNumbers(v: MatValue | undefined): Float64Array | undefined {
  return v && v.type === 'numeric' ? v.data : undefined;
}

// ---------------------------------------------------------------------------
// Minimal writer (little-endian, optionally compressed) — used by tests
// ---------------------------------------------------------------------------

export type MatWriteValue = number | number[] | Float64Array | string | MatWriteValue[] | { [field: string]: MatWriteValue } | Array<{ [field: string]: MatWriteValue }>;

/** Tag `{ __cell: [...] }` to write a cell array; plain arrays of numbers are written as row vectors. */
export interface MatCell {
  __cell: MatWriteValue[];
}

function pad8(n: number): number {
  return Math.ceil(n / 8) * 8;
}

function tagged(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + pad8(payload.length));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, type, true);
  dv.setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function i32(values: number[]): Uint8Array {
  const b = new Uint8Array(values.length * 4);
  const dv = new DataView(b.buffer);
  values.forEach((v, i) => dv.setInt32(i * 4, v, true));
  return b;
}

function matrixElement(name: string, value: unknown): Uint8Array {
  const flags = (cls: number) => tagged(MI.UINT32, (() => { const b = new Uint8Array(8); new DataView(b.buffer).setUint32(0, cls, true); return b; })());
  const nameEl = tagged(MI.INT8, new TextEncoder().encode(name));
  let body: Uint8Array[];
  if (typeof value === 'string') {
    const codes = Array.from(value, (c) => c.codePointAt(0)!);
    const b = new Uint8Array(codes.length * 2);
    const dv = new DataView(b.buffer);
    codes.forEach((c, i) => dv.setUint16(i * 2, c, true));
    body = [flags(4), tagged(MI.INT32, i32([codes.length ? 1 : 0, codes.length])), nameEl, tagged(MI.UINT16, b)];
  } else if (typeof value === 'number' || value instanceof Float64Array || (Array.isArray(value) && value.every((v) => typeof v === 'number'))) {
    const arr = typeof value === 'number' ? [value] : Array.from(value as ArrayLike<number>);
    const b = new Uint8Array(arr.length * 8);
    const dv = new DataView(b.buffer);
    arr.forEach((v, i) => dv.setFloat64(i * 8, v, true));
    body = [flags(6), tagged(MI.INT32, i32([arr.length ? 1 : 0, arr.length])), nameEl, tagged(MI.DOUBLE, b)];
  } else if (value && typeof value === 'object' && '__cell' in (value as object)) {
    const items = (value as MatCell).__cell;
    body = [flags(1), tagged(MI.INT32, i32([1, items.length])), nameEl, ...items.map((v) => matrixElement('', v))];
  } else {
    const items = (Array.isArray(value) ? value : [value]) as Array<Record<string, unknown>>;
    const fields = Array.from(new Set(items.flatMap((it) => Object.keys(it))));
    const len = maxOfAll(1, fields.map((f) => f.length + 1));
    const names = new Uint8Array(len * fields.length);
    fields.forEach((f, i) => names.set(new TextEncoder().encode(f), i * len));
    const fieldLen = new Uint8Array(8);
    new DataView(fieldLen.buffer).setUint32(0, (4 << 16) | MI.INT32, true);
    new DataView(fieldLen.buffer).setInt32(4, len, true);
    body = [flags(2), tagged(MI.INT32, i32([1, items.length])), nameEl, fieldLen, tagged(MI.INT8, names)];
    for (const it of items) for (const f of fields) body.push(it[f] === undefined ? tagged(MI.MATRIX, new Uint8Array(0)) : matrixElement('', it[f]));
  }
  return tagged(MI.MATRIX, concat(body));
}

/** Write a Level 5 MAT-file with the given variables (little-endian; compressed when asked). */
export function writeMat5(variables: Record<string, unknown>, options: { compress?: boolean; header?: string } = {}): Uint8Array {
  const header = new Uint8Array(128).fill(32);
  header.set(new TextEncoder().encode((options.header ?? 'MATLAB 5.0 MAT-file, written by Panelwise').slice(0, 116)));
  header.fill(0, 116, 124);
  header[124] = 0x00;
  header[125] = 0x01;
  header[126] = 'I'.charCodeAt(0);
  header[127] = 'M'.charCodeAt(0);
  const parts: Uint8Array[] = [header];
  for (const [name, value] of Object.entries(variables)) {
    const m = matrixElement(name, value);
    if (options.compress) {
      const z = zlibSync(m);
      const tag = new Uint8Array(8);
      new DataView(tag.buffer).setUint32(0, MI.COMPRESSED, true);
      new DataView(tag.buffer).setUint32(4, z.length, true);
      parts.push(tag, z);
    } else {
      parts.push(m);
    }
  }
  return concat(parts);
}
