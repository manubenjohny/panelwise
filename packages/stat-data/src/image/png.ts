/**
 * Pure-TypeScript PNG decoder.
 *
 * Supports every PNG colour type (0 grey, 2 RGB, 3 palette, 4 grey+alpha, 6 RGBA) at every legal bit
 * depth (1/2/4/8/16; 16-bit samples are reduced to 8 bits by taking the high byte), PLTE + tRNS
 * (palette alpha and grey/RGB colour-key transparency), all five scanline filters, Adam7 interlacing
 * and multiple IDAT chunks. CRCs, gamma and ICC profiles are ignored.
 */
import { unzlibSync } from 'fflate';
import { assertImageDimensions, errorMessage, readU32BE, type DecodedImage } from './common.js';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Adam7 passes: [xStart, yStart, xStep, yStep]. */
const ADAM7: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const VALID_DEPTHS: Record<number, number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  return true;
}

/** Header-only PNG dimensions (IHDR), or null when the bytes are not a PNG. */
export function readPngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isPng(bytes) || bytes.length < 24) return null;
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  return { width: readU32BE(bytes, 16), height: readU32BE(bytes, 20) };
}

interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
}

interface RowContext {
  header: PngHeader;
  /** RGBA lookup for palette images (256 entries) or grey levels for low-bit grey. */
  palette: Uint8Array | null;
  /** Number of valid palette entries. */
  paletteSize: number;
  /** Grey colour key (native sample value) or -1. */
  greyKey: number;
  /** RGB colour key (native sample values) or null. */
  rgbKey: [number, number, number] | null;
}

export function decodePng(bytes: Uint8Array): DecodedImage {
  if (!isPng(bytes)) throw new Error('PNG: not a PNG file (bad signature)');

  let header: PngHeader | null = null;
  let plte: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let idatLength = 0;

  let pos = 8;
  // Every iteration advances pos by at least 12 bytes, so this loop is bounded by the file size.
  while (pos + 8 <= bytes.length) {
    const length = readU32BE(bytes, pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const dataStart = pos + 8;
    if (length > 0x7fffffff || dataStart + length > bytes.length) {
      throw new Error(`PNG: file is truncated (chunk ${JSON.stringify(type)} runs past the end of the data)`);
    }
    const data = bytes.subarray(dataStart, dataStart + length);
    pos = dataStart + length + 4; // skip CRC

    if (type === 'IHDR') {
      if (length < 13) throw new Error('PNG: IHDR chunk is too short');
      header = {
        width: readU32BE(data, 0),
        height: readU32BE(data, 4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
      if (data[10] !== 0) throw new Error(`PNG: unsupported compression method ${data[10]}`);
      if (data[11] !== 0) throw new Error(`PNG: unsupported filter method ${data[11]}`);
      if (header.interlace > 1) throw new Error(`PNG: unsupported interlace method ${header.interlace}`);
      const depths = VALID_DEPTHS[header.colorType];
      if (!depths) throw new Error(`PNG: invalid colour type ${header.colorType}`);
      if (!depths.includes(header.bitDepth)) {
        throw new Error(`PNG: invalid bit depth ${header.bitDepth} for colour type ${header.colorType}`);
      }
      assertImageDimensions('PNG', header.width, header.height);
    } else if (header === null) {
      throw new Error('PNG: IHDR must be the first chunk');
    } else if (type === 'PLTE') {
      if (length % 3 !== 0 || length === 0 || length > 768) throw new Error('PNG: invalid PLTE chunk');
      plte = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
      idatLength += length;
    } else if (type === 'IEND') {
      break;
    }
  }

  if (!header) throw new Error('PNG: missing IHDR chunk');
  if (idat.length === 0) throw new Error('PNG: no image data (missing IDAT chunk)');
  if (header.colorType === 3 && !plte) throw new Error('PNG: palette image without a PLTE chunk');

  const { width, height, bitDepth, colorType, interlace } = header;
  const bitsPerPixel = CHANNELS[colorType] * bitDepth;
  const bpp = Math.max(1, bitsPerPixel >> 3);

  // Pass geometry and total decompressed size.
  const passes: Array<{ x0: number; y0: number; dx: number; dy: number; w: number; h: number; rowBytes: number }> = [];
  if (interlace === 1) {
    for (const [x0, y0, dx, dy] of ADAM7) {
      const w = width > x0 ? Math.ceil((width - x0) / dx) : 0;
      const h = height > y0 ? Math.ceil((height - y0) / dy) : 0;
      if (w > 0 && h > 0) passes.push({ x0, y0, dx, dy, w, h, rowBytes: Math.ceil((w * bitsPerPixel) / 8) });
    }
  } else {
    passes.push({ x0: 0, y0: 0, dx: 1, dy: 1, w: width, h: height, rowBytes: Math.ceil((width * bitsPerPixel) / 8) });
  }
  let expected = 0;
  for (const p of passes) expected += (p.rowBytes + 1) * p.h;
  // Deflate cannot expand data by more than ~1032:1 — reject impossible sizes before allocating.
  if (expected > idatLength * 1032 + 1024) {
    throw new Error(`PNG: image data is truncated (${idatLength} compressed bytes cannot hold a ${width}×${height} image)`);
  }

  let compressed: Uint8Array;
  if (idat.length === 1) {
    compressed = idat[0];
  } else {
    compressed = new Uint8Array(idatLength);
    let o = 0;
    for (const c of idat) {
      compressed.set(c, o);
      o += c.length;
    }
  }

  let raw: Uint8Array;
  try {
    raw = unzlibSync(compressed, { out: new Uint8Array(expected) });
  } catch (e) {
    throw new Error(`PNG: image data is corrupt or truncated (${errorMessage(e)})`);
  }
  if (raw.length < expected) {
    throw new Error(`PNG: image data is truncated (${raw.length} of ${expected} bytes)`);
  }

  const ctx = buildRowContext(header, plte, trns);
  const rgba = new Uint8Array(width * height * 4);

  let offset = 0;
  for (const p of passes) {
    unfilter(raw, offset, p.rowBytes, p.h, bpp);
    if (interlace === 0) {
      for (let y = 0; y < p.h; y++) {
        decodeRow(ctx, raw, offset + y * (p.rowBytes + 1) + 1, p.w, rgba, y * width * 4);
      }
    } else {
      const tmp = new Uint8Array(p.w * 4);
      for (let y = 0; y < p.h; y++) {
        decodeRow(ctx, raw, offset + y * (p.rowBytes + 1) + 1, p.w, tmp, 0);
        const outY = p.y0 + y * p.dy;
        let o = (outY * width + p.x0) * 4;
        const step = p.dx * 4;
        for (let x = 0, t = 0; x < p.w; x++, t += 4, o += step) {
          rgba[o] = tmp[t];
          rgba[o + 1] = tmp[t + 1];
          rgba[o + 2] = tmp[t + 2];
          rgba[o + 3] = tmp[t + 3];
        }
      }
    }
    offset += (p.rowBytes + 1) * p.h;
  }

  return { width, height, rgba };
}

function buildRowContext(header: PngHeader, plte: Uint8Array | null, trns: Uint8Array | null): RowContext {
  const ctx: RowContext = { header, palette: null, paletteSize: 0, greyKey: -1, rgbKey: null };
  const { colorType } = header;
  if (colorType === 3 && plte) {
    const n = plte.length / 3;
    const pal = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) pal[i * 4 + 3] = 255; // out-of-range indices → opaque black
    for (let i = 0; i < n; i++) {
      pal[i * 4] = plte[i * 3];
      pal[i * 4 + 1] = plte[i * 3 + 1];
      pal[i * 4 + 2] = plte[i * 3 + 2];
      pal[i * 4 + 3] = trns && i < trns.length ? trns[i] : 255;
    }
    ctx.palette = pal;
    ctx.paletteSize = n;
  } else if (colorType === 0 && trns && trns.length >= 2) {
    // Native sample value (0..2^bitDepth-1); an out-of-range key simply never matches.
    ctx.greyKey = (trns[0] << 8) | trns[1];
  } else if (colorType === 2 && trns && trns.length >= 6) {
    ctx.rgbKey = [(trns[0] << 8) | trns[1], (trns[2] << 8) | trns[3], (trns[4] << 8) | trns[5]];
  }
  return ctx;
}

/** Reverse PNG scanline filtering in place. `offset` points at the first filter-type byte. */
export function unfilter(raw: Uint8Array, offset: number, rowBytes: number, rows: number, bpp: number): void {
  let prev = -1;
  for (let y = 0; y < rows; y++) {
    const ft = raw[offset];
    const cur = offset + 1;
    switch (ft) {
      case 0:
        break;
      case 1:
        for (let i = bpp; i < rowBytes; i++) raw[cur + i] = raw[cur + i] + raw[cur + i - bpp];
        break;
      case 2:
        if (prev >= 0) for (let i = 0; i < rowBytes; i++) raw[cur + i] = raw[cur + i] + raw[prev + i];
        break;
      case 3:
        if (prev >= 0) {
          for (let i = 0; i < bpp && i < rowBytes; i++) raw[cur + i] = raw[cur + i] + (raw[prev + i] >> 1);
          for (let i = bpp; i < rowBytes; i++) {
            raw[cur + i] = raw[cur + i] + ((raw[cur + i - bpp] + raw[prev + i]) >> 1);
          }
        } else {
          for (let i = bpp; i < rowBytes; i++) raw[cur + i] = raw[cur + i] + (raw[cur + i - bpp] >> 1);
        }
        break;
      case 4:
        if (prev >= 0) {
          for (let i = 0; i < bpp && i < rowBytes; i++) raw[cur + i] = raw[cur + i] + raw[prev + i];
          for (let i = bpp; i < rowBytes; i++) {
            const a = raw[cur + i - bpp];
            const b = raw[prev + i];
            const c = raw[prev + i - bpp];
            const pa = b > c ? b - c : c - b;
            const pb = a > c ? a - c : c - a;
            const pcRaw = a + b - c - c;
            const pc = pcRaw < 0 ? -pcRaw : pcRaw;
            raw[cur + i] = raw[cur + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          }
        } else {
          for (let i = bpp; i < rowBytes; i++) raw[cur + i] = raw[cur + i] + raw[cur + i - bpp];
        }
        break;
      default:
        throw new Error(`PNG: invalid filter type ${ft} on scanline ${y} (corrupt data)`);
    }
    prev = cur;
    offset = cur + rowBytes;
  }
}

/** Convert one unfiltered scanline (starting at `src`) of `w` pixels into RGBA at `out[o]`. */
function decodeRow(ctx: RowContext, raw: Uint8Array, src: number, w: number, out: Uint8Array, o: number): void {
  const { colorType, bitDepth } = ctx.header;
  switch (colorType) {
    case 6:
      if (bitDepth === 8) {
        out.set(raw.subarray(src, src + w * 4), o);
      } else {
        for (let x = 0, s = src; x < w; x++, s += 8, o += 4) {
          out[o] = raw[s];
          out[o + 1] = raw[s + 2];
          out[o + 2] = raw[s + 4];
          out[o + 3] = raw[s + 6];
        }
      }
      return;
    case 2: {
      const key = ctx.rgbKey;
      if (bitDepth === 8) {
        for (let x = 0, s = src; x < w; x++, s += 3, o += 4) {
          const r = raw[s];
          const g = raw[s + 1];
          const b = raw[s + 2];
          out[o] = r;
          out[o + 1] = g;
          out[o + 2] = b;
          out[o + 3] = key && r === key[0] && g === key[1] && b === key[2] ? 0 : 255;
        }
      } else {
        for (let x = 0, s = src; x < w; x++, s += 6, o += 4) {
          out[o] = raw[s];
          out[o + 1] = raw[s + 2];
          out[o + 2] = raw[s + 4];
          let a = 255;
          if (key) {
            const r = (raw[s] << 8) | raw[s + 1];
            const g = (raw[s + 2] << 8) | raw[s + 3];
            const b = (raw[s + 4] << 8) | raw[s + 5];
            if (r === key[0] && g === key[1] && b === key[2]) a = 0;
          }
          out[o + 3] = a;
        }
      }
      return;
    }
    case 4:
      if (bitDepth === 8) {
        for (let x = 0, s = src; x < w; x++, s += 2, o += 4) {
          const g = raw[s];
          out[o] = g;
          out[o + 1] = g;
          out[o + 2] = g;
          out[o + 3] = raw[s + 1];
        }
      } else {
        for (let x = 0, s = src; x < w; x++, s += 4, o += 4) {
          const g = raw[s];
          out[o] = g;
          out[o + 1] = g;
          out[o + 2] = g;
          out[o + 3] = raw[s + 2];
        }
      }
      return;
    case 0: {
      const key = ctx.greyKey;
      if (bitDepth === 16) {
        for (let x = 0, s = src; x < w; x++, s += 2, o += 4) {
          const g = raw[s];
          out[o] = g;
          out[o + 1] = g;
          out[o + 2] = g;
          out[o + 3] = key >= 0 && ((g << 8) | raw[s + 1]) === key ? 0 : 255;
        }
      } else if (bitDepth === 8) {
        for (let x = 0, s = src; x < w; x++, s++, o += 4) {
          const g = raw[s];
          out[o] = g;
          out[o + 1] = g;
          out[o + 2] = g;
          out[o + 3] = g === key ? 0 : 255;
        }
      } else {
        const mask = (1 << bitDepth) - 1;
        const scale = 255 / mask;
        for (let x = 0; x < w; x++, o += 4) {
          const bit = x * bitDepth;
          const v = (raw[src + (bit >> 3)] >> (8 - bitDepth - (bit & 7))) & mask;
          const g = Math.round(v * scale);
          out[o] = g;
          out[o + 1] = g;
          out[o + 2] = g;
          out[o + 3] = v === key ? 0 : 255;
        }
      }
      return;
    }
    case 3: {
      const pal = ctx.palette!;
      if (bitDepth === 8) {
        for (let x = 0; x < w; x++, o += 4) {
          const p = raw[src + x] * 4;
          out[o] = pal[p];
          out[o + 1] = pal[p + 1];
          out[o + 2] = pal[p + 2];
          out[o + 3] = pal[p + 3];
        }
      } else {
        const mask = (1 << bitDepth) - 1;
        for (let x = 0; x < w; x++, o += 4) {
          const bit = x * bitDepth;
          const p = ((raw[src + (bit >> 3)] >> (8 - bitDepth - (bit & 7))) & mask) * 4;
          out[o] = pal[p];
          out[o + 1] = pal[p + 1];
          out[o + 2] = pal[p + 2];
          out[o + 3] = pal[p + 3];
        }
      }
      return;
    }
    default:
      throw new Error(`PNG: invalid colour type ${colorType}`);
  }
}
