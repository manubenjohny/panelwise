/**
 * Minimal NumPy `.npy` reader (format versions 1.0, 2.0 and 3.0) for numeric arrays:
 * float16/32/64, signed and unsigned integers up to 64 bits, and booleans, in either byte
 * order and in C or Fortran order. Object (pickled) arrays are rejected.
 *
 * Used for Suite2p outputs (`F.npy`, `Fneu.npy`, `iscell.npy`, `spks.npy`).
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

export interface NpyArray {
  dtype: string;
  shape: number[];
  fortranOrder: boolean;
  /** Values in C (row-major) order, converted to float64. */
  data: Float64Array;
}

function parseHeaderDict(text: string): { descr: string; fortran: boolean; shape: number[] } {
  const descr = /['"]descr['"]\s*:\s*['"]([^'"]+)['"]/.exec(text)?.[1];
  const fortran = /['"]fortran_order['"]\s*:\s*(True|False)/.exec(text)?.[1];
  const shapeText = /['"]shape['"]\s*:\s*\(([^)]*)\)/.exec(text)?.[1];
  if (!descr || fortran === undefined || shapeText === undefined) {
    throw new Error('Unreadable .npy header');
  }
  const shape = shapeText
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => {
      const n = Number(s.replace(/L$/, ''));
      if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid .npy shape "${shapeText}"`);
      return n;
    });
  return { descr, fortran: fortran === 'True', shape };
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  if (e === 0x1f) return f ? NaN : (s ? -1 : 1) * Infinity;
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

/** Item sizes in bytes that are read, for each kind of dtype (`b` and `?` are booleans). */
const NPY_ITEM_SIZES: Record<string, readonly number[]> = {
  f: [2, 4, 8],
  i: [1, 2, 4, 8],
  u: [1, 2, 4, 8],
  b: [1],
  '?': [1],
};

/** Detect the `.npy` magic string. */
export function isNpyFile(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 10 &&
    bytes[0] === 0x93 &&
    String.fromCharCode(bytes[1]!, bytes[2]!, bytes[3]!, bytes[4]!, bytes[5]!) === 'NUMPY'
  );
}

/** Parse a `.npy` file into a float64 array in C order. */
export function parseNpy(bytes: Uint8Array): NpyArray {
  if (!isNpyFile(bytes)) throw new Error('Not a NumPy .npy file');
  const major = bytes[6]!;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let headerLen: number;
  let headerStart: number;
  if (major === 1) {
    headerLen = dv.getUint16(8, true);
    headerStart = 10;
  } else if (major === 2 || major === 3) {
    // Versions 2 and 3 store the header length in four bytes, not two.
    if (bytes.length < 12) throw new Error('The .npy file is truncated');
    headerLen = dv.getUint32(8, true);
    headerStart = 12;
  } else {
    throw new Error(`Unsupported .npy format version ${major}`);
  }
  if (headerStart + headerLen > bytes.length) throw new Error('The .npy file is truncated');
  let header = '';
  for (let i = 0; i < headerLen; i++) header += String.fromCharCode(bytes[headerStart + i]!);
  const { descr, fortran, shape } = parseHeaderDict(header);
  const dataStart = headerStart + headerLen;
  const m = /^([<>|=]?)([fiub?])(\d*)$/.exec(descr);
  if (!m) throw new Error(`Unsupported .npy dtype "${descr}" (only numeric arrays can be read)`);
  const order = m[1];
  const kind = m[2]!;
  const size = kind === '?' ? 1 : Number(m[3] || '1');
  if (!NPY_ITEM_SIZES[kind]!.includes(size)) {
    // Read at another size, the numbers would be wrong without any sign of it.
    if (kind === 'f' && size > 8) {
      throw new Error(`This NumPy file stores ${size * 8}-bit floats, which cannot be read. Save it as float64 and import again.`);
    }
    throw new Error(`Unsupported .npy dtype "${descr}" (only numeric arrays can be read)`);
  }
  const little = order !== '>';
  const count = shape.reduce((a, b) => a * b, 1);
  if (dataStart + count * size > bytes.length) throw new Error('The .npy file is truncated');
  const raw = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const off = dataStart + i * size;
    let v: number;
    switch (kind) {
      case 'f':
        v = size === 4 ? dv.getFloat32(off, little) : size === 8 ? dv.getFloat64(off, little) : halfToFloat(dv.getUint16(off, little));
        break;
      case 'i':
        v =
          size === 1
            ? dv.getInt8(off)
            : size === 2
              ? dv.getInt16(off, little)
              : size === 4
                ? dv.getInt32(off, little)
                : Number(dv.getBigInt64(off, little));
        break;
      case 'u':
        v =
          size === 1
            ? dv.getUint8(off)
            : size === 2
              ? dv.getUint16(off, little)
              : size === 4
                ? dv.getUint32(off, little)
                : Number(dv.getBigUint64(off, little));
        break;
      default:
        v = bytes[off] ? 1 : 0;
    }
    raw[i] = v;
  }
  let data = raw;
  if (fortran && shape.length > 1) {
    // Convert column-major to row-major.
    data = new Float64Array(count);
    const strideF: number[] = [];
    let acc = 1;
    for (let d = 0; d < shape.length; d++) {
      strideF.push(acc);
      acc *= shape[d]!;
    }
    const idx = new Array<number>(shape.length).fill(0);
    for (let c = 0; c < count; c++) {
      let f = 0;
      for (let d = 0; d < shape.length; d++) f += idx[d]! * strideF[d]!;
      data[c] = raw[f]!;
      for (let d = shape.length - 1; d >= 0; d--) {
        idx[d]!++;
        if (idx[d]! < shape[d]!) break;
        idx[d] = 0;
      }
    }
  }
  return { dtype: descr, shape, fortranOrder: fortran, data };
}

/** Rows of a 2-D array (1-D arrays become one row). */
export function npyRows(arr: NpyArray): Float64Array[] {
  if (arr.shape.length === 1) return [arr.data];
  if (arr.shape.length !== 2) throw new Error(`Expected a 2-D array, got shape (${arr.shape.join(', ')})`);
  const [rows, cols] = arr.shape as [number, number];
  return Array.from({ length: rows }, (_, r) => arr.data.subarray(r * cols, (r + 1) * cols));
}

/** Build a `.npy` (v1.0, little-endian float32 or float64, C order) — used by tests and exports. */
export function writeNpy(data: ArrayLike<number>, shape: number[], dtype: '<f4' | '<f8' = '<f4'): Uint8Array {
  const dict = `{'descr': '${dtype}', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }`;
  let headerLen = dict.length + 1;
  const total = 10 + headerLen;
  const pad = (64 - (total % 64)) % 64;
  headerLen += pad;
  const size = dtype === '<f4' ? 4 : 8;
  const out = new Uint8Array(10 + headerLen + data.length * size);
  out[0] = 0x93;
  'NUMPY'.split('').forEach((ch, i) => (out[1 + i] = ch.charCodeAt(0)));
  out[6] = 1;
  out[7] = 0;
  const dv = new DataView(out.buffer);
  dv.setUint16(8, headerLen, true);
  const headerText = dict + ' '.repeat(pad) + '\n';
  for (let i = 0; i < headerText.length; i++) out[10 + i] = headerText.charCodeAt(i);
  const start = 10 + headerLen;
  for (let i = 0; i < data.length; i++) {
    if (size === 4) dv.setFloat32(start + i * 4, data[i]!, true);
    else dv.setFloat64(start + i * 8, data[i]!, true);
  }
  return out;
}
