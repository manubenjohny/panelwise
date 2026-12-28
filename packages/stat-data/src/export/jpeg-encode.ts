/**
 * Baseline JPEG (JFIF) encoder for exported figures: 8-bit YCbCr, no chroma subsampling (every
 * pixel keeps its own colour, so coloured lines and text stay sharp), the standard Huffman tables
 * of the JPEG standard's Annex K, and the resolution written in the JFIF header.
 *
 * JPEG is lossy: flat colours next to text and lines pick up faint ripples, more so at low
 * quality. PNG and TIFF are exact; JPEG is for where a small file matters or a journal asks for it.
 *
 * Pure TypeScript, no DOM, no Node builtins.
 */

export interface JpegEncodeOptions {
  /** 1 (smallest file) to 100 (best picture). Default 95. */
  quality?: number;
  /** Resolution written in the file's header, in dots per inch. Default 300. */
  dpi?: number;
}

/** Default quality of exported JPEGs: high, since figures are full of text and thin lines. */
export const DEFAULT_JPEG_QUALITY = 95;

/** A JPEG holds at most 65535 pixels along either side. */
export const MAX_JPEG_SIDE = 65535;

// Annex K.1: quantisation tables for quality 50, in reading order (row by row).
// prettier-ignore
const BASE_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];
// prettier-ignore
const BASE_CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
];

/** Reading-order index of the i-th coefficient along the zigzag. */
// prettier-ignore
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10,
  17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63,
];

// Annex K.3: the standard Huffman tables (number of codes of each length 1–16, then the symbols).
const DC_LUMA_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_CHROMA_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUMA_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
// prettier-ignore
const AC_LUMA_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
const AC_CHROMA_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
// prettier-ignore
const AC_CHROMA_VALUES = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

/** Scale factors of the fast (Arai–Agui–Nakajima) cosine transform, one per row and column. */
const AAN = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379];

/** The quantisation table for a quality of 1–100 (the scaling every JPEG writer uses). */
function quantTable(base: readonly number[], quality: number): Uint8Array {
  const scale = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  const out = new Uint8Array(64);
  for (let i = 0; i < 64; i++) out[i] = Math.max(1, Math.min(255, Math.floor((base[i] * scale + 50) / 100)));
  return out;
}

/** 1 ÷ (quantiser × transform scale), in reading order: one multiply both descales and quantises. */
function divisors(table: Uint8Array): Float64Array {
  const out = new Float64Array(64);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) out[row * 8 + col] = 1 / (table[row * 8 + col] * AAN[row] * AAN[col] * 8);
  }
  return out;
}

interface HuffmanCodes {
  code: Uint16Array;
  size: Uint8Array;
}

function huffmanCodes(bits: readonly number[], values: readonly number[]): HuffmanCodes {
  const code = new Uint16Array(256);
  const size = new Uint8Array(256);
  let next = 0;
  let k = 0;
  for (let length = 1; length <= 16; length++) {
    for (let i = 0; i < bits[length - 1]; i++) {
      code[values[k]] = next;
      size[values[k]] = length;
      next += 1;
      k += 1;
    }
    next <<= 1;
  }
  return { code, size };
}

/** The 8 × 8 block, transformed in place (forward cosine transform, scaled). */
function forwardDct(d: Float64Array): void {
  for (let pass = 0; pass < 2; pass++) {
    const step = pass === 0 ? 1 : 8; // along rows, then along columns
    const next = pass === 0 ? 8 : 1;
    for (let i = 0, o = 0; i < 8; i++, o += next) {
      const d0 = d[o];
      const d1 = d[o + step];
      const d2 = d[o + 2 * step];
      const d3 = d[o + 3 * step];
      const d4 = d[o + 4 * step];
      const d5 = d[o + 5 * step];
      const d6 = d[o + 6 * step];
      const d7 = d[o + 7 * step];
      const t0 = d0 + d7;
      const t7 = d0 - d7;
      const t1 = d1 + d6;
      const t6 = d1 - d6;
      const t2 = d2 + d5;
      const t5 = d2 - d5;
      const t3 = d3 + d4;
      const t4 = d3 - d4;
      // Even part
      const e0 = t0 + t3;
      const e3 = t0 - t3;
      const e1 = t1 + t2;
      const e2 = t1 - t2;
      d[o] = e0 + e1;
      d[o + 4 * step] = e0 - e1;
      const z1 = (e2 + e3) * 0.707106781;
      d[o + 2 * step] = e3 + z1;
      d[o + 6 * step] = e3 - z1;
      // Odd part
      const o0 = t4 + t5;
      const o1 = t5 + t6;
      const o2 = t6 + t7;
      const z5 = (o0 - o2) * 0.382683433;
      const z2 = 0.5411961 * o0 + z5;
      const z4 = 1.306562965 * o2 + z5;
      const z3 = o1 * 0.707106781;
      const z11 = t7 + z3;
      const z13 = t7 - z3;
      d[o + 5 * step] = z13 + z2;
      d[o + 3 * step] = z13 - z2;
      d[o + step] = z11 + z4;
      d[o + 7 * step] = z11 - z4;
    }
  }
}

/** Bytes written so far, growing as needed, with the bit packing of the compressed data. */
class JpegWriter {
  bytes: Uint8Array;
  length = 0;
  private acc = 0;
  private held = 0;

  constructor(capacity: number) {
    this.bytes = new Uint8Array(Math.max(1024, capacity));
  }

  private room(extra: number): void {
    if (this.length + extra <= this.bytes.length) return;
    const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.length + extra));
    grown.set(this.bytes.subarray(0, this.length));
    this.bytes = grown;
  }

  byte(value: number): void {
    this.room(1);
    this.bytes[this.length++] = value & 0xff;
  }

  word(value: number): void {
    this.room(2);
    this.bytes[this.length++] = (value >> 8) & 0xff;
    this.bytes[this.length++] = value & 0xff;
  }

  /** The lowest `count` bits of `value`, most significant first; a 0xFF byte is followed by 0x00. */
  bits(value: number, count: number): void {
    this.acc = (this.acc << count) | (value & ((1 << count) - 1));
    this.held += count;
    while (this.held >= 8) {
      const out = (this.acc >> (this.held - 8)) & 0xff;
      this.room(2);
      this.bytes[this.length++] = out;
      if (out === 0xff) this.bytes[this.length++] = 0;
      this.held -= 8;
    }
    this.acc &= (1 << this.held) - 1;
  }

  /** Fill the last byte with 1s, as the standard asks. */
  flush(): void {
    if (this.held > 0) this.bits(0x7f, 8 - this.held);
  }
}

/** How many bits the size of `magnitude` takes (0 for 0). */
function bitLength(magnitude: number): number {
  let n = 0;
  while (magnitude > 0) {
    n += 1;
    magnitude >>= 1;
  }
  return n;
}

/**
 * Encode an RGBA image as a baseline JPEG. Alpha is dropped (exports are drawn on an opaque
 * background). Throws if a side is longer than a JPEG can hold.
 */
export function encodeRgbaToJpeg(width: number, height: number, rgba: Uint8Array, options: JpegEncodeOptions = {}): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('JPEG: the image has no pixels');
  }
  if (width > MAX_JPEG_SIDE || height > MAX_JPEG_SIDE) {
    throw new Error(`A JPEG cannot be larger than ${MAX_JPEG_SIDE} pixels along a side (this one is ${width} × ${height}). Choose a lower resolution, or TIFF.`);
  }
  if (rgba.length < width * height * 4) throw new Error('JPEG: pixel data is shorter than the image');
  const quality = Math.max(1, Math.min(100, Math.round(options.quality ?? DEFAULT_JPEG_QUALITY)));
  const density = Math.max(1, Math.min(65535, Math.round(options.dpi ?? 300)));

  const lumaTable = quantTable(BASE_LUMA, quality);
  const chromaTable = quantTable(BASE_CHROMA, quality);
  const lumaDiv = divisors(lumaTable);
  const chromaDiv = divisors(chromaTable);
  const dcLuma = huffmanCodes(DC_LUMA_BITS, DC_VALUES);
  const dcChroma = huffmanCodes(DC_CHROMA_BITS, DC_VALUES);
  const acLuma = huffmanCodes(AC_LUMA_BITS, AC_LUMA_VALUES);
  const acChroma = huffmanCodes(AC_CHROMA_BITS, AC_CHROMA_VALUES);

  const w = new JpegWriter(Math.ceil(width * height * 0.6) + 2048);

  // Start of image, JFIF header with the resolution.
  w.word(0xffd8);
  w.word(0xffe0);
  w.word(16);
  for (const ch of [0x4a, 0x46, 0x49, 0x46, 0x00]) w.byte(ch); // "JFIF\0"
  w.word(0x0101); // version 1.01
  w.byte(1); // densities are dots per inch
  w.word(density);
  w.word(density);
  w.byte(0);
  w.byte(0); // no thumbnail

  // Quantisation tables, along the zigzag.
  w.word(0xffdb);
  w.word(2 + 2 * 65);
  w.byte(0);
  for (let i = 0; i < 64; i++) w.byte(lumaTable[ZIGZAG[i]]);
  w.byte(1);
  for (let i = 0; i < 64; i++) w.byte(chromaTable[ZIGZAG[i]]);

  // Frame: 8 bits, three components, none subsampled.
  w.word(0xffc0);
  w.word(17);
  w.byte(8);
  w.word(height);
  w.word(width);
  w.byte(3);
  for (const [id, table] of [
    [1, 0],
    [2, 1],
    [3, 1],
  ]) {
    w.byte(id);
    w.byte(0x11);
    w.byte(table);
  }

  // Huffman tables.
  const tables: Array<[number, readonly number[], readonly number[]]> = [
    [0x00, DC_LUMA_BITS, DC_VALUES],
    [0x10, AC_LUMA_BITS, AC_LUMA_VALUES],
    [0x01, DC_CHROMA_BITS, DC_VALUES],
    [0x11, AC_CHROMA_BITS, AC_CHROMA_VALUES],
  ];
  w.word(0xffc4);
  w.word(2 + tables.reduce((n, [, bits, values]) => n + 1 + bits.length + values.length, 0));
  for (const [id, bits, values] of tables) {
    w.byte(id);
    for (const b of bits) w.byte(b);
    for (const v of values) w.byte(v);
  }

  // Scan: all three components, the whole spectrum.
  w.word(0xffda);
  w.word(12);
  w.byte(3);
  w.byte(1);
  w.byte(0x00);
  w.byte(2);
  w.byte(0x11);
  w.byte(3);
  w.byte(0x11);
  w.byte(0);
  w.byte(63);
  w.byte(0);

  const yBlock = new Float64Array(64);
  const cbBlock = new Float64Array(64);
  const crBlock = new Float64Array(64);
  const along = new Int32Array(64); // quantised coefficients, along the zigzag

  const writeBlock = (block: Float64Array, div: Float64Array, lastDc: number, dc: HuffmanCodes, ac: HuffmanCodes): number => {
    forwardDct(block);
    for (let i = 0; i < 64; i++) {
      const at = ZIGZAG[i];
      const q = block[at] * div[at];
      along[i] = q > 0 ? Math.floor(q + 0.5) : -Math.floor(0.5 - q);
    }
    // The block's mean, as its difference from the block before.
    // Kept within what 8-bit pixels can give, so the difference always has a code.
    const mean = Math.max(-1024, Math.min(1023, along[0]));
    const diff = mean - lastDc;
    if (diff === 0) {
      w.bits(dc.code[0], dc.size[0]);
    } else {
      const n = bitLength(Math.abs(diff));
      w.bits(dc.code[n], dc.size[n]);
      w.bits(diff < 0 ? diff - 1 : diff, n);
    }
    // The rest: runs of zeros, each ended by a value.
    let last = 63;
    while (last > 0 && along[last] === 0) last -= 1;
    let run = 0;
    for (let i = 1; i <= last; i++) {
      const value = Math.max(-1023, Math.min(1023, along[i]));
      if (value === 0) {
        run += 1;
        continue;
      }
      while (run > 15) {
        w.bits(ac.code[0xf0], ac.size[0xf0]); // sixteen zeros
        run -= 16;
      }
      const n = bitLength(Math.abs(value));
      const symbol = (run << 4) | n;
      w.bits(ac.code[symbol], ac.size[symbol]);
      w.bits(value < 0 ? value - 1 : value, n);
      run = 0;
    }
    if (last < 63) w.bits(ac.code[0], ac.size[0]); // nothing more in this block
    return mean;
  };

  let dcY = 0;
  let dcCb = 0;
  let dcCr = 0;
  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      // Past the right and bottom edges the last pixel is repeated.
      for (let row = 0; row < 8; row++) {
        const y = Math.min(height - 1, by + row);
        for (let col = 0; col < 8; col++) {
          const x = Math.min(width - 1, bx + col);
          const p = (y * width + x) * 4;
          const r = rgba[p];
          const g = rgba[p + 1];
          const b = rgba[p + 2];
          const at = row * 8 + col;
          yBlock[at] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
          cbBlock[at] = -0.168736 * r - 0.331264 * g + 0.5 * b;
          crBlock[at] = 0.5 * r - 0.418688 * g - 0.081312 * b;
        }
      }
      dcY = writeBlock(yBlock, lumaDiv, dcY, dcLuma, acLuma);
      dcCb = writeBlock(cbBlock, chromaDiv, dcCb, dcChroma, acChroma);
      dcCr = writeBlock(crBlock, chromaDiv, dcCr, dcChroma, acChroma);
    }
  }
  w.flush();
  w.word(0xffd9);
  return w.bytes.slice(0, w.length);
}
