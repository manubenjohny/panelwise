/**
 * Pure-TypeScript TIFF decoder aimed at microscopy and publication images.
 *
 * - Byte orders II and MM; classic TIFF (42) and BigTIFF (43); multi-page (IFD chain) via `page`.
 * - Strips and tiles; PlanarConfiguration 1 (chunky) and 2 (planar).
 * - Compression: 1 none, 5 LZW (incl. old-style LSB-first streams), 8 / 32946 Deflate, 32773 PackBits,
 *   7 JPEG (with JPEGTables, via the built-in JPEG decoder).
 * - Predictor 2 (horizontal differencing, 8/16/32-bit) and 3 (floating point).
 * - Photometric 0 WhiteIsZero, 1 BlackIsZero, 2 RGB, 3 Palette, 5 CMYK, 6 YCbCr (JPEG only).
 * - BitsPerSample 1–16 / 32 unsigned, 8/16/32 signed, 16/32/64-bit IEEE float.
 * - First ExtraSample of type associated/unassociated alpha becomes the alpha channel.
 *
 * Display mapping (ImageJ-style auto contrast): 8-bit data is used as-is; 16-bit / 32-bit / float
 * colour samples are mapped linearly from the image's min..max to 0..255 and the range is reported in
 * `info.rescaled`. NaN maps to 0. Multi-channel non-RGB images show their first sample as grey.
 */
import { inflateSync, unzlibSync } from 'fflate';
import { assertImageDimensions, errorMessage, type DecodedImage } from './common.js';
import { decodeJpegWithOptions, type JpegColorTransform } from './jpeg.js';

export interface TiffDecodeInfo {
  /** Number of images (IFDs) in the file. */
  pages: number;
  bitsPerSample: number;
  samplesPerPixel: number;
  photometric: number;
  compression: number;
  sampleFormat: number;
  /** Present when >8-bit or floating-point data was linearly mapped from [min, max] to 0..255. */
  rescaled?: { min: number; max: number };
}

export interface TiffDecodeOptions {
  /** Zero-based page (IFD) index. Default 0. */
  page?: number;
}

const TYPE_SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4, 0, 0, 8, 8, 8];
const MAX_PAGES = 100_000;

const TAG = {
  ImageWidth: 256,
  ImageLength: 257,
  BitsPerSample: 258,
  Compression: 259,
  Photometric: 262,
  FillOrder: 266,
  StripOffsets: 273,
  SamplesPerPixel: 277,
  RowsPerStrip: 278,
  StripByteCounts: 279,
  PlanarConfiguration: 284,
  Predictor: 317,
  ColorMap: 320,
  TileWidth: 322,
  TileLength: 323,
  TileOffsets: 324,
  TileByteCounts: 325,
  ExtraSamples: 338,
  SampleFormat: 339,
  JPEGTables: 347,
} as const;

interface IfdEntry {
  type: number;
  count: number;
  /** Absolute file offset of the value bytes. */
  offset: number;
}

type Ifd = Map<number, IfdEntry>;

/** Common surface of the typed arrays used for sample storage. */
interface NumArray {
  [index: number]: number;
  readonly length: number;
  set(array: ArrayLike<number>, offset?: number): void;
  subarray(begin?: number, end?: number): NumArray;
}

type SampleKind = 'u8' | 'u16' | 'u32' | 'i8' | 'i16' | 'i32' | 'f16' | 'f32' | 'f64' | 'bits';

class TiffFile {
  readonly le: boolean;
  readonly big: boolean;
  readonly firstIfd: number;
  private readonly view: DataView;

  constructor(readonly data: Uint8Array) {
    if (data.length < 8) throw new Error('TIFF: file is too short');
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data[0] === 0x49 && data[1] === 0x49) this.le = true;
    else if (data[0] === 0x4d && data[1] === 0x4d) this.le = false;
    else throw new Error('TIFF: not a TIFF file (bad byte-order mark)');
    const version = this.u16(2);
    if (version === 42) {
      this.big = false;
      this.firstIfd = this.u32(4);
    } else if (version === 43) {
      this.big = true;
      if (data.length < 16 || this.u16(4) !== 8) throw new Error('TIFF: unsupported BigTIFF offset size');
      this.firstIfd = this.u64(8);
    } else {
      throw new Error(`TIFF: not a TIFF file (version ${version})`);
    }
  }

  private check(o: number, n: number): void {
    if (o < 0 || o + n > this.data.length) throw new Error('TIFF: file is truncated or corrupt (offset out of range)');
  }

  u16(o: number): number {
    this.check(o, 2);
    return this.view.getUint16(o, this.le);
  }

  u32(o: number): number {
    this.check(o, 4);
    return this.view.getUint32(o, this.le);
  }

  u64(o: number): number {
    this.check(o, 8);
    const lo = this.view.getUint32(o + (this.le ? 0 : 4), this.le);
    const hi = this.view.getUint32(o + (this.le ? 4 : 0), this.le);
    if (hi > 0x1fffff) throw new Error('TIFF: 64-bit offset is too large');
    return hi * 4294967296 + lo;
  }

  /** Offsets of every IFD in the chain (loop-safe, bounded). */
  ifdOffsets(): number[] {
    const out: number[] = [];
    const seen = new Set<number>();
    const len = this.data.length;
    let off = this.firstIfd;
    while (off !== 0 && out.length < MAX_PAGES) {
      if (seen.has(off) || off + (this.big ? 8 : 2) > len) break;
      seen.add(off);
      out.push(off);
      let next: number;
      if (this.big) {
        const n = this.u64(off);
        const np = off + 8 + n * 20;
        if (np + 8 > len) break;
        next = this.u64(np);
      } else {
        const n = this.u16(off);
        const np = off + 2 + n * 12;
        if (np + 4 > len) break;
        next = this.u32(np);
      }
      off = next;
    }
    return out;
  }

  readIfd(off: number): Ifd {
    const ifd: Ifd = new Map();
    const n = this.big ? this.u64(off) : this.u16(off);
    const entrySize = this.big ? 20 : 12;
    const start = off + (this.big ? 8 : 2);
    if (n > 65535 || start + n * entrySize > this.data.length) throw new Error('TIFF: image directory is truncated');
    const inlineSize = this.big ? 8 : 4;
    for (let i = 0; i < n; i++) {
      const e = start + i * entrySize;
      const tag = this.u16(e);
      const type = this.u16(e + 2);
      const count = this.big ? this.u64(e + 4) : this.u32(e + 4);
      const valuePos = e + (this.big ? 12 : 8);
      const size = (TYPE_SIZES[type] ?? 0) * count;
      if (size === 0 && count !== 0) continue; // unknown type
      const offset = size <= inlineSize ? valuePos : this.big ? this.u64(valuePos) : this.u32(valuePos);
      ifd.set(tag, { type, count, offset });
    }
    return ifd;
  }

  values(e: IfdEntry): number[] {
    const size = TYPE_SIZES[e.type] ?? 0;
    this.check(e.offset, size * e.count);
    const out = new Array<number>(e.count);
    const v = this.view;
    const le = this.le;
    for (let i = 0; i < e.count; i++) {
      const o = e.offset + i * size;
      switch (e.type) {
        case 1:
        case 2:
        case 7:
          out[i] = this.data[o];
          break;
        case 6:
          out[i] = v.getInt8(o);
          break;
        case 3:
          out[i] = v.getUint16(o, le);
          break;
        case 8:
          out[i] = v.getInt16(o, le);
          break;
        case 4:
        case 13:
          out[i] = v.getUint32(o, le);
          break;
        case 9:
          out[i] = v.getInt32(o, le);
          break;
        case 5: {
          const den = v.getUint32(o + 4, le);
          out[i] = den === 0 ? 0 : v.getUint32(o, le) / den;
          break;
        }
        case 10: {
          const den = v.getInt32(o + 4, le);
          out[i] = den === 0 ? 0 : v.getInt32(o, le) / den;
          break;
        }
        case 11:
          out[i] = v.getFloat32(o, le);
          break;
        case 12:
          out[i] = v.getFloat64(o, le);
          break;
        case 16:
        case 17:
        case 18:
          out[i] = this.u64(o);
          break;
        default:
          out[i] = 0;
      }
    }
    return out;
  }

  bytes(e: IfdEntry): Uint8Array {
    const n = (TYPE_SIZES[e.type] ?? 0) * e.count;
    this.check(e.offset, n);
    return this.data.subarray(e.offset, e.offset + n);
  }
}

function isTiffHeader(b: Uint8Array): boolean {
  return (
    b.length >= 4 &&
    ((b[0] === 0x49 && b[1] === 0x49 && (b[2] === 42 || b[2] === 43) && b[3] === 0) ||
      (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && (b[3] === 42 || b[3] === 43)))
  );
}

export function isTiff(bytes: Uint8Array): boolean {
  return isTiffHeader(bytes);
}

/** Header-only dimensions of the first TIFF page, or null. */
export function readTiffSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isTiffHeader(bytes)) return null;
  try {
    const t = new TiffFile(bytes);
    const ifd = t.readIfd(t.firstIfd);
    const w = ifd.get(TAG.ImageWidth);
    const h = ifd.get(TAG.ImageLength);
    if (!w || !h) return null;
    return { width: t.values(w)[0], height: t.values(h)[0] };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Decompressors
// ---------------------------------------------------------------------------

/** TIFF LZW (MSB-first, early change) with automatic fallback to old-style LSB-first streams. */
export function lzwDecode(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  const oldStyle = src.length >= 2 && src[0] === 0 && (src[1] & 1) === 1;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Int32Array(4096);
  for (let i = 0; i < 256; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    first[i] = i;
    length[i] = 1;
  }
  const totalBits = src.length * 8;
  const n = src.length;
  let bitPos = 0;
  let width = 9;
  let next = 258;
  let prev = -1;
  let op = 0;
  const earlyChange = oldStyle ? 0 : 1;

  while (op < expected) {
    if (bitPos + width > totalBits) break;
    const bi = bitPos >>> 3;
    const b0 = src[bi];
    const b1 = bi + 1 < n ? src[bi + 1] : 0;
    const b2 = bi + 2 < n ? src[bi + 2] : 0;
    let code: number;
    if (oldStyle) {
      code = ((b0 | (b1 << 8) | (b2 << 16)) >>> (bitPos & 7)) & ((1 << width) - 1);
    } else {
      code = (((b0 << 16) | (b1 << 8) | b2) >>> (24 - width - (bitPos & 7))) & ((1 << width) - 1);
    }
    bitPos += width;
    if (code === 257) break; // EOI
    if (code === 256) {
      width = 9;
      next = 258;
      prev = -1;
      continue;
    }
    if (prev === -1) {
      if (code > 255) throw new Error('TIFF: corrupt LZW data (invalid first code)');
      out[op++] = code;
      prev = code;
      continue;
    }
    if (code > next || (code === next && next >= 4096)) throw new Error('TIFF: corrupt LZW data (code out of range)');
    if (next < 4096) {
      // New entry = string(prev) + first char of string(code) (KwKwK when code === next).
      prefix[next] = prev;
      suffix[next] = code === next ? first[prev] : first[code];
      first[next] = first[prev];
      length[next] = length[prev] + 1;
      next++;
      if (next + earlyChange >= 1 << width && width < 12) width++;
    }
    // Emit string(code) backwards.
    const len = length[code];
    let c = code;
    for (let i = len - 1; i >= 0; i--) {
      if (op + i < expected) out[op + i] = suffix[c];
      c = prefix[c];
    }
    op += len;
    prev = code;
  }
  if (op < expected) throw new Error(`TIFF: LZW data is truncated (${op} of ${expected} bytes)`);
  return out;
}

export function unpackBits(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let ip = 0;
  let op = 0;
  while (op < expected && ip < src.length) {
    const n = src[ip++];
    if (n < 128) {
      const count = n + 1;
      if (ip + count > src.length) throw new Error('TIFF: PackBits data is truncated');
      const take = Math.min(count, expected - op);
      out.set(src.subarray(ip, ip + take), op);
      ip += count;
      op += take;
    } else if (n > 128) {
      if (ip >= src.length) throw new Error('TIFF: PackBits data is truncated');
      const count = 257 - n;
      const take = Math.min(count, expected - op);
      out.fill(src[ip++], op, op + take);
      op += take;
    }
  }
  if (op < expected) throw new Error(`TIFF: PackBits data is truncated (${op} of ${expected} bytes)`);
  return out;
}

function inflateChunk(src: Uint8Array, expected: number): Uint8Array {
  let out: Uint8Array;
  try {
    out = unzlibSync(src, { out: new Uint8Array(expected) });
  } catch (zlibError) {
    try {
      out = inflateSync(src, { out: new Uint8Array(expected) });
    } catch {
      throw new Error(`TIFF: Deflate data is corrupt or truncated (${errorMessage(zlibError)})`);
    }
  }
  if (out.length < expected) throw new Error(`TIFF: Deflate data is truncated (${out.length} of ${expected} bytes)`);
  return out;
}

function reverseBits(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) {
    let b = src[i];
    b = ((b & 0xf0) >> 4) | ((b & 0x0f) << 4);
    b = ((b & 0xcc) >> 2) | ((b & 0x33) << 2);
    b = ((b & 0xaa) >> 1) | ((b & 0x55) << 1);
    out[i] = b;
  }
  return out;
}

function halfToFloat(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * frac * 5.960464477539063e-8; // 2^-24
  if (exp === 31) return frac ? NaN : sign * Infinity;
  return sign * (1 + frac / 1024) * 2 ** (exp - 15);
}

function allocSamples(kind: SampleKind, bps: number, n: number): NumArray {
  switch (kind) {
    case 'u8':
      return new Uint8Array(n);
    case 'bits':
      return bps <= 8 ? new Uint8Array(n) : new Uint16Array(n);
    case 'u16':
      return new Uint16Array(n);
    case 'u32':
      return new Uint32Array(n);
    case 'i8':
      return new Int8Array(n);
    case 'i16':
      return new Int16Array(n);
    case 'i32':
      return new Int32Array(n);
    case 'f16':
    case 'f32':
      return new Float32Array(n);
    case 'f64':
      return new Float64Array(n);
  }
}

// ---------------------------------------------------------------------------
// Decoder
// ---------------------------------------------------------------------------

/** One page decoded to samples (or to RGBA for JPEG-in-TIFF), before display mapping. */
type RawTiffPage =
  | { type: 'rgba'; width: number; height: number; rgba: Uint8Array; info: TiffDecodeInfo }
  | {
      type: 'samples';
      width: number;
      height: number;
      storage: NumArray;
      kind: SampleKind;
      bps: number;
      nKeep: number;
      photometric: number;
      alphaIdx: number;
      associated: boolean;
      info: TiffDecodeInfo;
      colorMap: () => number[];
    };

export function decodeTiff(
  bytes: Uint8Array,
  options: TiffDecodeOptions = {},
): DecodedImage & { info: TiffDecodeInfo } {
  const p = readTiffPage(bytes, options);
  if (p.type === 'rgba') return { width: p.width, height: p.height, rgba: p.rgba, info: p.info };
  const rgba = toRgba(p.storage, p.kind, p.bps, p.width * p.height, p.nKeep, p.photometric, p.alphaIdx, p.associated, p.info, p.colorMap);
  return { width: p.width, height: p.height, rgba, info: p.info };
}

function readTiffPage(bytes: Uint8Array, options: TiffDecodeOptions): RawTiffPage {
  const tiff = new TiffFile(bytes);
  const offsets = tiff.ifdOffsets();
  if (offsets.length === 0) throw new Error('TIFF: no image directory found (file is truncated or corrupt)');
  const page = options.page ?? 0;
  if (!Number.isInteger(page) || page < 0 || page >= offsets.length) {
    throw new Error(`TIFF: page ${page} does not exist (file has ${offsets.length} page${offsets.length === 1 ? '' : 's'})`);
  }
  const ifd = tiff.readIfd(offsets[page]);

  const arr = (tag: number): number[] | null => {
    const e = ifd.get(tag);
    return e ? tiff.values(e) : null;
  };
  const num = (tag: number, def: number): number => {
    const v = arr(tag);
    return v && v.length > 0 ? v[0] : def;
  };

  const width = num(TAG.ImageWidth, 0);
  const height = num(TAG.ImageLength, 0);
  if (!ifd.has(TAG.ImageWidth) || !ifd.has(TAG.ImageLength)) throw new Error('TIFF: missing image dimensions');
  assertImageDimensions('TIFF', width, height);

  const spp = num(TAG.SamplesPerPixel, 1);
  if (spp < 1 || spp > 256) throw new Error(`TIFF: invalid SamplesPerPixel ${spp}`);
  const bpsArr = arr(TAG.BitsPerSample) ?? [1];
  const bps = bpsArr[0];
  for (let i = 1; i < Math.min(spp, bpsArr.length); i++) {
    if (bpsArr[i] !== bps) throw new Error(`TIFF: mixed bit depths per sample (${bpsArr.join(',')}) are not supported`);
  }
  const compression = num(TAG.Compression, 1);
  const photometric = ifd.has(TAG.Photometric) ? num(TAG.Photometric, 1) : spp >= 3 ? 2 : 1;
  const planar = num(TAG.PlanarConfiguration, 1);
  if (planar !== 1 && planar !== 2) throw new Error(`TIFF: invalid PlanarConfiguration ${planar}`);
  const predictor = num(TAG.Predictor, 1);
  let sampleFormat = num(TAG.SampleFormat, 1);
  if (sampleFormat === 4 || sampleFormat === 0) sampleFormat = 1;
  const extra = arr(TAG.ExtraSamples) ?? [];
  const fillOrder = num(TAG.FillOrder, 1);

  // Chunk layout (strips or tiles).
  const tiled = ifd.has(TAG.TileWidth) && ifd.has(TAG.TileLength);
  const tw = tiled ? num(TAG.TileWidth, 0) : width;
  const th = tiled ? num(TAG.TileLength, 0) : Math.min(num(TAG.RowsPerStrip, height) || height, height);
  if (tw <= 0 || th <= 0) throw new Error('TIFF: invalid tile/strip size');
  const across = tiled ? Math.ceil(width / tw) : 1;
  const down = Math.ceil(height / th);
  const chunksPerPlane = across * down;
  const planes = planar === 2 ? spp : 1;
  const nChunks = chunksPerPlane * planes;
  const chunkOffsets = arr(tiled ? (ifd.has(TAG.TileOffsets) ? TAG.TileOffsets : TAG.StripOffsets) : TAG.StripOffsets);
  const chunkCounts = arr(tiled ? (ifd.has(TAG.TileByteCounts) ? TAG.TileByteCounts : TAG.StripByteCounts) : TAG.StripByteCounts);
  if (!chunkOffsets) throw new Error(`TIFF: missing ${tiled ? 'TileOffsets' : 'StripOffsets'}`);
  if (chunkOffsets.length < nChunks) {
    throw new Error(`TIFF: expected ${nChunks} ${tiled ? 'tiles' : 'strips'} but the file lists ${chunkOffsets.length}`);
  }

  const info: TiffDecodeInfo = {
    pages: offsets.length,
    bitsPerSample: bps,
    samplesPerPixel: spp,
    photometric,
    compression,
    sampleFormat,
  };

  const chunkBytes = (i: number, expectedRaw: number): Uint8Array | null => {
    const off = chunkOffsets[i];
    let cnt = chunkCounts && i < chunkCounts.length ? chunkCounts[i] : compression === 1 ? expectedRaw : bytes.length - off;
    if (cnt === 0) return null;
    if (off >= bytes.length) throw new Error(`TIFF: ${tiled ? 'tile' : 'strip'} ${i} starts past the end of the file (truncated)`);
    if (off + cnt > bytes.length) cnt = bytes.length - off; // short data is detected by the decompressors
    const src = bytes.subarray(off, off + cnt);
    return fillOrder === 2 ? reverseBits(src) : src;
  };

  const geometry = (ci: number) => {
    const tx = ci % across;
    const ty = (ci / across) | 0;
    const x0 = tx * tw;
    const y0 = ty * th;
    return { x0, y0, validW: Math.min(tw, width - x0), validH: Math.min(th, height - y0) };
  };

  // ----- JPEG-in-TIFF -----
  if (compression === 7) {
    if (planar !== 1) throw new Error('TIFF: planar JPEG-compressed TIFF is not supported — save as uncompressed or LZW TIFF');
    if (![0, 1, 2, 5, 6].includes(photometric)) {
      throw new Error(`TIFF: JPEG-compressed photometric ${photometric} is not supported — save as uncompressed or LZW TIFF`);
    }
    const tablesEntry = ifd.get(TAG.JPEGTables);
    const tables = tablesEntry ? tiff.bytes(tablesEntry) : undefined;
    const colorTransform: JpegColorTransform = photometric === 6 ? 'ycc' : photometric === 1 || photometric === 0 ? 'auto' : 'none';
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < nChunks; i++) {
      const { x0, y0, validW, validH } = geometry(i);
      const src = chunkBytes(i, 0);
      if (!src) continue;
      let img: DecodedImage;
      try {
        img = decodeJpegWithOptions(src, { tables, colorTransform });
      } catch (e) {
        throw new Error(
          `TIFF: could not decode JPEG-compressed ${tiled ? 'tile' : 'strip'} ${i} (${errorMessage(e)}) — save as uncompressed or LZW TIFF`,
        );
      }
      const w = Math.min(validW, img.width);
      const h = Math.min(validH, img.height);
      for (let y = 0; y < h; y++) {
        const s = y * img.width * 4;
        rgba.set(img.rgba.subarray(s, s + w * 4), ((y0 + y) * width + x0) * 4);
      }
    }
    if (photometric === 0) {
      for (let o = 0; o < rgba.length; o += 4) {
        rgba[o] = 255 - rgba[o];
        rgba[o + 1] = 255 - rgba[o + 1];
        rgba[o + 2] = 255 - rgba[o + 2];
      }
    }
    info.bitsPerSample = 8;
    return { type: 'rgba', width, height, rgba, info };
  }

  // ----- Generic sample path -----
  if (compression === 6) {
    throw new Error('TIFF: old-style JPEG compression (6) is not supported — save as uncompressed or LZW TIFF');
  }
  if (![1, 5, 8, 32946, 32773].includes(compression)) {
    throw new Error(`TIFF: compression scheme ${compression} is not supported — save as uncompressed or LZW TIFF`);
  }

  let colorIdx: number[];
  switch (photometric) {
    case 0:
    case 1:
    case 3:
      colorIdx = [0];
      break;
    case 2:
      if (spp < 3) throw new Error(`TIFF: RGB image with only ${spp} sample(s) per pixel`);
      colorIdx = [0, 1, 2];
      break;
    case 5:
      if (spp < 4) throw new Error(`TIFF: CMYK image with only ${spp} sample(s) per pixel`);
      colorIdx = [0, 1, 2, 3];
      break;
    case 6:
      throw new Error('TIFF: uncompressed YCbCr TIFF is not supported — save as RGB TIFF');
    default:
      throw new Error(`TIFF: photometric interpretation ${photometric} is not supported`);
  }
  const nColor = colorIdx.length;
  let alphaIdx = -1;
  let associated = false;
  if (extra.length > 0 && (extra[0] === 1 || extra[0] === 2)) {
    const idx = Math.max(spp - extra.length, nColor);
    if (idx < spp) {
      alphaIdx = idx;
      associated = extra[0] === 1;
    }
  }
  const nKeep = alphaIdx >= 0 ? alphaIdx + 1 : nColor;

  let kind: SampleKind;
  if (sampleFormat === 3) {
    if (bps === 16) kind = 'f16';
    else if (bps === 32) kind = 'f32';
    else if (bps === 64) kind = 'f64';
    else throw new Error(`TIFF: ${bps}-bit floating-point samples are not supported`);
  } else if (sampleFormat === 2) {
    if (bps === 8) kind = 'i8';
    else if (bps === 16) kind = 'i16';
    else if (bps === 32) kind = 'i32';
    else throw new Error(`TIFF: ${bps}-bit signed samples are not supported`);
  } else if (sampleFormat === 1) {
    if (bps === 8) kind = 'u8';
    else if (bps === 16) kind = 'u16';
    else if (bps === 32) kind = 'u32';
    else if (bps >= 1 && bps < 16) kind = 'bits';
    else throw new Error(`TIFF: ${bps}-bit samples are not supported`);
  } else {
    throw new Error(`TIFF: SampleFormat ${sampleFormat} is not supported`);
  }
  if (predictor === 2 && !(kind === 'u8' || kind === 'u16' || kind === 'u32' || kind === 'i8' || kind === 'i16' || kind === 'i32')) {
    throw new Error(`TIFF: horizontal predictor with ${bps}-bit ${sampleFormat === 3 ? 'float' : ''} samples is not supported`);
  }
  if (predictor === 3 && !(kind === 'f16' || kind === 'f32' || kind === 'f64')) {
    throw new Error('TIFF: floating-point predictor on non-float samples is not supported');
  }
  if (predictor !== 1 && predictor !== 2 && predictor !== 3) throw new Error(`TIFF: predictor ${predictor} is not supported`);
  if (photometric === 3 && kind !== 'u8' && kind !== 'bits' && kind !== 'u16') {
    throw new Error('TIFF: palette images must use unsigned integer indices');
  }

  if (compression === 1) {
    // Uncompressed data must physically fit in the file — reject impossible sizes before allocating.
    const chunkRowBytes = Math.ceil((tw * (planar === 2 ? 1 : spp) * bps) / 8);
    const needed = chunkRowBytes * height * (planar === 2 ? spp : 1) * across;
    if (needed > bytes.length) throw new Error(`TIFF: file is truncated (${bytes.length} bytes cannot hold a ${width}×${height} image)`);
  }
  const storage = allocSamples(kind, bps, width * height * nKeep);
  const sppIn = planar === 2 ? 1 : spp;
  const bytesPerSample = bps / 8;
  const rowSamples = tw * sppIn;
  const rowBytes = Math.ceil((rowSamples * bps) / 8);
  const tmp = allocSamples(kind, bps, rowSamples);
  const fpTmp = predictor === 3 ? new Uint8Array(rowBytes) : null;
  const le = tiff.le;

  for (let i = 0; i < nChunks; i++) {
    const plane = (i / chunksPerPlane) | 0;
    if (planar === 2 && plane >= nKeep) continue;
    const { x0, y0, validW, validH } = geometry(i % chunksPerPlane);
    const rowsInChunk = tiled ? th : validH;
    const expected = rowBytes * rowsInChunk;
    const minimum = rowBytes * validH;
    const src = chunkBytes(i, expected);
    let raw: Uint8Array;
    if (!src) {
      raw = new Uint8Array(expected);
    } else if (compression === 1) {
      if (src.length < minimum) throw new Error(`TIFF: ${tiled ? 'tile' : 'strip'} ${i} is truncated`);
      raw = predictor === 3 ? src.slice() : src;
    } else if (compression === 5) {
      raw = lzwDecode(src, minimum);
    } else if (compression === 32773) {
      raw = unpackBits(src, minimum);
    } else {
      raw = inflateChunk(src, minimum);
    }
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

    for (let r = 0; r < validH; r++) {
      const ro = r * rowBytes;
      if (fpTmp) {
        // Floating-point predictor: byte-wise differencing, then MSB-first byte planes → file byte order.
        const nb = rowSamples * bytesPerSample;
        for (let k = ro + sppIn; k < ro + nb; k++) raw[k] = raw[k] + raw[k - sppIn];
        fpTmp.set(raw.subarray(ro, ro + nb));
        for (let c = 0; c < rowSamples; c++) {
          for (let b = 0; b < bytesPerSample; b++) {
            raw[ro + c * bytesPerSample + (le ? bytesPerSample - 1 - b : b)] = fpTmp[b * rowSamples + c];
          }
        }
      }
      // Unpack the row's samples.
      switch (kind) {
        case 'u8':
          tmp.set(raw.subarray(ro, ro + rowSamples));
          break;
        case 'i8':
          for (let k = 0; k < rowSamples; k++) tmp[k] = raw[ro + k];
          break;
        case 'u16':
        case 'i16':
          if (le) for (let k = 0, p = ro; k < rowSamples; k++, p += 2) tmp[k] = raw[p] | (raw[p + 1] << 8);
          else for (let k = 0, p = ro; k < rowSamples; k++, p += 2) tmp[k] = (raw[p] << 8) | raw[p + 1];
          break;
        case 'u32':
          for (let k = 0; k < rowSamples; k++) tmp[k] = dv.getUint32(ro + k * 4, le);
          break;
        case 'i32':
          for (let k = 0; k < rowSamples; k++) tmp[k] = dv.getInt32(ro + k * 4, le);
          break;
        case 'f16':
          for (let k = 0; k < rowSamples; k++) tmp[k] = halfToFloat(dv.getUint16(ro + k * 2, le));
          break;
        case 'f32':
          for (let k = 0; k < rowSamples; k++) tmp[k] = dv.getFloat32(ro + k * 4, le);
          break;
        case 'f64':
          for (let k = 0; k < rowSamples; k++) tmp[k] = dv.getFloat64(ro + k * 8, le);
          break;
        case 'bits': {
          const mask = (1 << bps) - 1;
          let acc = 0;
          let accBits = 0;
          let p = ro;
          for (let k = 0; k < rowSamples; k++) {
            while (accBits < bps) {
              acc = ((acc << 8) | raw[p++]) & 0xffffff;
              accBits += 8;
            }
            accBits -= bps;
            tmp[k] = (acc >>> accBits) & mask;
          }
          break;
        }
      }
      if (predictor === 2) {
        for (let k = sppIn; k < rowSamples; k++) tmp[k] = tmp[k] + tmp[k - sppIn];
      }
      // Scatter into the image.
      const base = ((y0 + r) * width + x0) * nKeep;
      if (planar === 1 && nKeep === sppIn) {
        storage.set(tmp.subarray(0, validW * sppIn), base);
      } else if (planar === 1) {
        for (let x = 0; x < validW; x++) {
          const s = x * sppIn;
          const d = base + x * nKeep;
          for (let k = 0; k < nKeep; k++) storage[d + k] = tmp[s + k];
        }
      } else {
        for (let x = 0; x < validW; x++) storage[base + x * nKeep + plane] = tmp[x];
      }
    }
  }

  const colorMap = () => {
    const e = ifd.get(TAG.ColorMap);
    if (!e) throw new Error('TIFF: palette image without a ColorMap');
    return tiff.values(e);
  };
  return { type: 'samples', width, height, storage, kind, bps, nKeep, photometric, alphaIdx, associated, info, colorMap };
}

function toRgba(
  s: NumArray,
  kind: SampleKind,
  bps: number,
  n: number,
  nKeep: number,
  photometric: number,
  alphaIdx: number,
  associated: boolean,
  info: TiffDecodeInfo,
  colorMap: () => number[],
): Uint8Array {
  const rgba = new Uint8Array(n * 4);

  if (photometric === 3) {
    const map = colorMap();
    const size = Math.floor(map.length / 3);
    for (let p = 0, o = 0; p < n; p++, o += 4) {
      const idx = s[p * nKeep];
      if (idx < size) {
        rgba[o] = map[idx] >> 8;
        rgba[o + 1] = map[size + idx] >> 8;
        rgba[o + 2] = map[2 * size + idx] >> 8;
      }
      rgba[o + 3] = 255;
    }
  } else if (photometric === 5) {
    const maxV = kind === 'u8' ? 255 : kind === 'bits' ? (1 << bps) - 1 : kind === 'u16' ? 65535 : 0;
    if (maxV === 0) throw new Error(`TIFF: ${bps}-bit CMYK is not supported`);
    const f = 1 / maxV;
    for (let p = 0, o = 0; p < n; p++, o += 4) {
      const b = p * nKeep;
      const k = 1 - s[b + 3] * f;
      rgba[o] = Math.round(255 * (1 - s[b] * f) * k);
      rgba[o + 1] = Math.round(255 * (1 - s[b + 1] * f) * k);
      rgba[o + 2] = Math.round(255 * (1 - s[b + 2] * f) * k);
      rgba[o + 3] = 255;
    }
  } else {
    const nColor = photometric === 2 ? 3 : 1;
    const invert = photometric === 0;
    const rescale = kind !== 'u8' && kind !== 'i8' && !(kind === 'bits' && bps <= 8);
    let map: (v: number) => number;
    if (kind === 'u8') {
      map = (v) => v;
    } else if (kind === 'i8') {
      map = (v) => v + 128;
    } else if (!rescale) {
      const f = 255 / ((1 << bps) - 1);
      map = (v) => Math.round(v * f);
    } else {
      let min = Infinity;
      let max = -Infinity;
      for (let p = 0; p < n; p++) {
        const b = p * nKeep;
        for (let c = 0; c < nColor; c++) {
          const v = s[b + c];
          if (v < min && v !== -Infinity) min = v;
          if (v > max && v !== Infinity) max = v;
        }
      }
      if (min === Infinity) {
        min = 0;
        max = 0;
      }
      info.rescaled = { min, max };
      const range = max - min;
      const lo = min;
      map = (v) => {
        if (v !== v) return 0; // NaN
        if (range <= 0) return v > lo ? 255 : 0;
        const m = ((v - lo) * 255) / range;
        return m <= 0 ? 0 : m >= 255 ? 255 : Math.round(m);
      };
      if (kind === 'u16' || kind === 'i16' || (kind === 'bits' && bps > 8)) {
        // Integer data: a lookup table is much faster than per-sample arithmetic.
        const offset = kind === 'i16' ? 32768 : 0;
        const lut = new Uint8Array(65536);
        for (let i = 0; i < 65536; i++) lut[i] = map(i - offset);
        map = (v) => lut[v + offset];
      }
    }
    for (let p = 0, o = 0; p < n; p++, o += 4) {
      const b = p * nKeep;
      if (nColor === 3) {
        rgba[o] = map(s[b]);
        rgba[o + 1] = map(s[b + 1]);
        rgba[o + 2] = map(s[b + 2]);
      } else {
        let g = map(s[b]);
        if (invert) g = 255 - g;
        rgba[o] = g;
        rgba[o + 1] = g;
        rgba[o + 2] = g;
      }
      rgba[o + 3] = 255;
    }
  }

  if (alphaIdx >= 0) {
    let amap: (v: number) => number;
    switch (kind) {
      case 'u8':
        amap = (v) => v;
        break;
      case 'bits':
        amap = (v) => Math.round((v * 255) / ((1 << bps) - 1));
        break;
      case 'u16':
        amap = (v) => Math.round(v / 257);
        break;
      case 'u32':
        amap = (v) => Math.round(v / 16843009);
        break;
      case 'i8':
        amap = (v) => (v <= 0 ? 0 : Math.round((v * 255) / 127));
        break;
      case 'i16':
        amap = (v) => (v <= 0 ? 0 : Math.round((v * 255) / 32767));
        break;
      case 'i32':
        amap = (v) => (v <= 0 ? 0 : Math.round((v * 255) / 2147483647));
        break;
      default:
        amap = (v) => (v !== v || v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));
    }
    for (let p = 0, o = 3; p < n; p++, o += 4) {
      const a = amap(s[p * nKeep + alphaIdx]);
      rgba[o] = a;
      if (associated && a < 255) {
        const oc = o - 3;
        if (a === 0) {
          rgba[oc] = 0;
          rgba[oc + 1] = 0;
          rgba[oc + 2] = 0;
        } else {
          const f = 255 / a;
          rgba[oc] = Math.min(255, Math.round(rgba[oc] * f));
          rgba[oc + 1] = Math.min(255, Math.round(rgba[oc + 1] * f));
          rgba[oc + 2] = Math.min(255, Math.round(rgba[oc + 2] * f));
        }
      }
    }
  }
  return rgba;
}

// ---------------------------------------------------------------------------
// Raw channels and metadata (fluorescence pictures)
// ---------------------------------------------------------------------------

/** The samples of one page as separate channels, at their own bit depth (no display mapping). */
export interface TiffChannels {
  width: number;
  height: number;
  /** One array per channel: Uint8Array (≤ 8-bit) or Uint16Array (9–16 bit, or rescaled wider data). */
  channels: Array<Uint8Array | Uint16Array>;
  bitDepth: 8 | 16;
  /** True for RGB (or palette) pictures, whose channels are red, green and blue. */
  rgb: boolean;
  /** Present when 32-bit or floating-point values were mapped linearly from [min, max] onto 0–65535. */
  rescaled?: { min: number; max: number };
}

/** Decode a page to raw channels: 8- or 16-bit samples stay as they are (no contrast stretch). */
export function decodeTiffChannels(bytes: Uint8Array, options: TiffDecodeOptions = {}): TiffChannels {
  const p = readTiffPage(bytes, options);
  const n = p.width * p.height;
  if (p.type === 'rgba') {
    const chans = [0, 1, 2].map((c) => {
      const a = new Uint8Array(n);
      for (let i = 0; i < n; i++) a[i] = p.rgba[i * 4 + c];
      return a;
    });
    const grey = chans[0].every((v, i) => v === chans[1][i] && v === chans[2][i]);
    return { width: p.width, height: p.height, channels: grey ? [chans[0]] : chans, bitDepth: 8, rgb: !grey };
  }
  if (p.photometric === 5) throw new Error('TIFF: CMYK pictures cannot be used as fluorescence channels');
  if (p.photometric === 3) {
    const map = p.colorMap();
    const size = Math.floor(map.length / 3);
    const chans = [0, 1, 2].map(() => new Uint8Array(n));
    for (let i = 0; i < n; i++) {
      const idx = p.storage[i * p.nKeep];
      if (idx < size) {
        chans[0][i] = map[idx] >> 8;
        chans[1][i] = map[size + idx] >> 8;
        chans[2][i] = map[2 * size + idx] >> 8;
      }
    }
    return { width: p.width, height: p.height, channels: chans, bitDepth: 8, rgb: true };
  }
  const nColour = p.alphaIdx >= 0 ? p.alphaIdx : p.nKeep;
  const out: TiffChannels = { width: p.width, height: p.height, channels: [], bitDepth: 8, rgb: p.photometric === 2 };
  const s = p.storage;
  const wide = p.kind === 'u32' || p.kind === 'i32' || p.kind === 'f16' || p.kind === 'f32' || p.kind === 'f64';
  let min = Infinity;
  let max = -Infinity;
  if (wide) {
    for (let i = 0; i < n * p.nKeep; i++) {
      if (i % p.nKeep >= nColour) continue;
      const v = s[i];
      if (v !== v || v === Infinity || v === -Infinity) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (min === Infinity) {
      min = 0;
      max = 0;
    }
    out.rescaled = { min, max };
  }
  const sixteen = wide || p.kind === 'u16' || p.kind === 'i16' || (p.kind === 'bits' && p.bps > 8);
  out.bitDepth = sixteen ? 16 : 8;
  const top = sixteen ? 65535 : 255;
  const range = max - min;
  for (let c = 0; c < nColour; c++) {
    const a = sixteen ? new Uint16Array(n) : new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let v = s[i * p.nKeep + c];
      if (wide) v = v !== v || range <= 0 ? 0 : ((v - min) / range) * 65535;
      else if (p.kind === 'i16') v += 32768;
      else if (p.kind === 'i8') v += 128;
      if (p.photometric === 0) v = (p.kind === 'bits' ? (1 << p.bps) - 1 : top) - v;
      a[i] = v < 0 ? 0 : v > top ? top : Math.round(v);
    }
    out.channels.push(a);
  }
  return out;
}

/** ImageJ hyperstack settings stored in a TIFF (ImageDescription + IJMetadata tags). */
export interface ImageJTiffInfo {
  channels?: number;
  slices?: number;
  frames?: number;
  /** Calibration unit, e.g. `micron`, `nm`. */
  unit?: string;
  /** Display range per channel (min, max). */
  ranges?: Array<[number, number]>;
  /** Lookup table per channel: 768 bytes (256 reds, 256 greens, 256 blues). */
  luts?: Uint8Array[];
  /** Slice / channel labels. */
  labels?: string[];
}

export interface OmeTiffInfo {
  sizeC?: number;
  sizeZ?: number;
  sizeT?: number;
  dimensionOrder?: string;
  /** Pixel size in µm. */
  physicalSizeXUm?: number;
  channels: Array<{ name?: string; color?: string }>;
}

export interface TiffMetadata {
  pages: number;
  width: number;
  height: number;
  description?: string;
  /** Pixels per resolution unit (TIFF XResolution). */
  xResolution?: number;
  resolutionUnit?: number;
  imagej?: ImageJTiffInfo;
  ome?: OmeTiffInfo;
  /** Size of one pixel in µm, from ImageJ, OME or TIFF resolution tags; absent when not calibrated. */
  umPerPixel?: number;
}

const IJ_TYPES = { info: 0x696e666f, labl: 0x6c61626c, rang: 0x72616e67, luts: 0x6c757473 } as const;
const UNIT_TO_UM: Record<string, number> = {
  micron: 1,
  microns: 1,
  um: 1,
  'µm': 1,
  'μm': 1,
  '\\u00b5m': 1,
  nm: 0.001,
  nanometer: 0.001,
  mm: 1000,
  cm: 10000,
  m: 1e6,
  inch: 25400,
};

function parseOme(xml: string): OmeTiffInfo {
  const attr = (src: string, name: string): string | undefined => new RegExp(`\\b${name}="([^"]*)"`).exec(src)?.[1];
  const pixels = /<(?:\w+:)?Pixels\b[^>]*>/.exec(xml)?.[0] ?? '';
  const num = (v: string | undefined) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const info: OmeTiffInfo = {
    sizeC: num(attr(pixels, 'SizeC')),
    sizeZ: num(attr(pixels, 'SizeZ')),
    sizeT: num(attr(pixels, 'SizeT')),
    dimensionOrder: attr(pixels, 'DimensionOrder'),
    channels: [],
  };
  const px = num(attr(pixels, 'PhysicalSizeX'));
  if (px && px > 0) {
    const unit = (attr(pixels, 'PhysicalSizeXUnit') ?? 'µm').toLowerCase();
    const f = UNIT_TO_UM[unit] ?? UNIT_TO_UM[unit.replace('μ', 'µ')] ?? 1;
    info.physicalSizeXUm = px * f;
  }
  for (const m of xml.matchAll(/<(?:\w+:)?Channel\b[^>]*>/g)) {
    const name = attr(m[0], 'Name');
    const c = num(attr(m[0], 'Color'));
    let color: string | undefined;
    if (c !== undefined) {
      const u = c >>> 0; // signed RGBA int
      color = `#${[u >>> 24, (u >>> 16) & 255, (u >>> 8) & 255].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    }
    info.channels.push({ ...(name ? { name } : {}), ...(color ? { color } : {}) });
  }
  return info;
}

/** Calibration, ImageJ hyperstack settings and OME metadata of a TIFF (first page). */
export function readTiffMetadata(bytes: Uint8Array): TiffMetadata {
  const tiff = new TiffFile(bytes);
  const offsets = tiff.ifdOffsets();
  if (offsets.length === 0) throw new Error('TIFF: no image directory found');
  const ifd = tiff.readIfd(offsets[0]);
  const first = (tag: number): number | undefined => {
    const e = ifd.get(tag);
    return e ? tiff.values(e)[0] : undefined;
  };
  const meta: TiffMetadata = { pages: offsets.length, width: first(256) ?? 0, height: first(257) ?? 0 };
  const descEntry = ifd.get(270);
  if (descEntry) {
    const raw = tiff.bytes(descEntry);
    const end = raw.indexOf(0);
    meta.description = new TextDecoder('utf-8').decode(end >= 0 ? raw.subarray(0, end) : raw);
  }
  meta.xResolution = first(282);
  meta.resolutionUnit = first(296);
  const desc = meta.description ?? '';

  if (desc.startsWith('ImageJ=')) {
    const ij: ImageJTiffInfo = {};
    const kv = new Map(desc.split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)] as const));
    const int = (k: string) => (kv.has(k) && Number.isFinite(Number(kv.get(k))) ? Number(kv.get(k)) : undefined);
    ij.channels = int('channels');
    ij.slices = int('slices');
    ij.frames = int('frames');
    if (kv.has('unit')) ij.unit = kv.get('unit')!.trim();
    const countsEntry = ifd.get(50838);
    const dataEntry = ifd.get(50839);
    if (countsEntry && dataEntry) {
      try {
        const counts = tiff.values(countsEntry);
        const data = tiff.bytes(dataEntry);
        const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const le = tiff.le;
        if (counts.length > 0 && data.length >= 4 && dv.getUint32(0, le) === 0x494a494a) {
          const nTypes = (counts[0] - 4) / 8;
          let pos = counts[0];
          let ci = 1;
          for (let t = 0; t < nTypes; t++) {
            const type = dv.getUint32(4 + t * 8, le);
            const n = dv.getUint32(8 + t * 8, le);
            for (let k = 0; k < n && ci < counts.length; k++, ci++) {
              const len = counts[ci];
              const item = data.subarray(pos, pos + len);
              if (type === IJ_TYPES.rang) {
                const r: Array<[number, number]> = [];
                for (let o = 0; o + 16 <= item.length; o += 16) r.push([dv.getFloat64(pos + o, le), dv.getFloat64(pos + o + 8, le)]);
                ij.ranges = r;
              } else if (type === IJ_TYPES.luts && len === 768) {
                (ij.luts ??= []).push(item.slice());
              } else if (type === IJ_TYPES.labl) {
                let str = '';
                for (let o = 0; o + 1 < item.length; o += 2) str += String.fromCharCode(dv.getUint16(pos + o, le));
                (ij.labels ??= []).push(str);
              }
              pos += len;
            }
          }
        }
      } catch {
        // Unreadable IJMetadata: keep what the description gave.
      }
    }
    meta.imagej = ij;
    const f = ij.unit ? UNIT_TO_UM[ij.unit.toLowerCase()] : undefined;
    if (f && meta.xResolution && meta.xResolution > 0) meta.umPerPixel = f / meta.xResolution;
  } else if (/<(?:\w+:)?OME\b/.test(desc)) {
    meta.ome = parseOme(desc);
    if (meta.ome.physicalSizeXUm) meta.umPerPixel = meta.ome.physicalSizeXUm;
  }
  if (meta.umPerPixel === undefined && meta.xResolution && meta.xResolution > 0 && (meta.resolutionUnit === 3 || meta.resolutionUnit === 2)) {
    // Centimetre / inch resolution: only trust values finer than print resolutions (> 5000 px/cm ≈ 2 µm/px).
    const umPer = (meta.resolutionUnit === 3 ? 10000 : 25400) / meta.xResolution;
    if (umPer < 2 && meta.resolutionUnit === 3) meta.umPerPixel = umPer;
  }
  return meta;
}
