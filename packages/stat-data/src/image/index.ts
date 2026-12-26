/**
 * Pure-TypeScript image codecs for figure assembly: format sniffing, header-only size probing and
 * full decoders for PNG, JPEG (baseline + progressive) and TIFF (incl. 16-bit / float microscopy data).
 * Zero DOM and zero Node builtins — usable in the browser, Tauri and the Node CLI.
 */
import { MAX_IMAGE_PIXELS, type DecodedImage } from './common.js';
import { decodeJpeg, isJpeg, readJpegSize } from './jpeg.js';
import { decodePng, isPng, readPngSize } from './png.js';
import { decodeTiff, isTiff, readTiffSize } from './tiff.js';

export type { DecodedImage } from './common.js';
export { MAX_IMAGE_PIXELS } from './common.js';
export { decodePng } from './png.js';
export { decodeJpeg, decodeJpegWithOptions, type JpegColorTransform, type JpegDecodeOptions } from './jpeg.js';
export {
  decodeTiff,
  decodeTiffChannels,
  readTiffMetadata,
  type ImageJTiffInfo,
  type OmeTiffInfo,
  type TiffChannels,
  type TiffDecodeInfo,
  type TiffDecodeOptions,
  type TiffMetadata,
} from './tiff.js';
export { base64ToBytes, bytesToBase64, parseDataUri, toDataUri } from './base64.js';

export type SniffedImageType = 'png' | 'jpeg' | 'tiff' | 'svg' | 'pdf' | 'eps' | 'emf' | 'gif' | 'webp' | 'bmp' | null;

const SNIFF_TEXT_WINDOW = 65536;

function startsWithAscii(b: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > b.length) return false;
  for (let i = 0; i < text.length; i++) if (b[offset + i] !== text.charCodeAt(i)) return false;
  return true;
}

/** Decode the first bytes of a (UTF-8 / UTF-16) text file for sniffing purposes. */
function headText(b: Uint8Array): string {
  let start = 0;
  let utf16: 'le' | 'be' | null = null;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) start = 3;
  else if (b[0] === 0xff && b[1] === 0xfe) {
    utf16 = 'le';
    start = 2;
  } else if (b[0] === 0xfe && b[1] === 0xff) {
    utf16 = 'be';
    start = 2;
  }
  const end = Math.min(b.length, start + SNIFF_TEXT_WINDOW);
  let s = '';
  const codes: number[] = [];
  if (utf16) {
    for (let i = start; i + 1 < end; i += 2) codes.push(utf16 === 'le' ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
  } else {
    for (let i = start; i < end; i++) codes.push(b[i]); // ASCII-compatible view is enough for markup sniffing
  }
  for (let i = 0; i < codes.length; i += 8192) s += String.fromCharCode.apply(null, codes.slice(i, i + 8192));
  return s;
}

function looksLikeSvg(b: Uint8Array): boolean {
  const t = headText(b);
  let i = 0;
  const n = t.length;
  // Every iteration advances i or returns, so this is bounded by the window size.
  while (i < n) {
    const c = t.charCodeAt(i);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0xfeff) {
      i++;
      continue;
    }
    if (c !== 0x3c) return false; // '<'
    if (t.startsWith('<?', i)) {
      const e = t.indexOf('?>', i + 2);
      if (e < 0) return false;
      i = e + 2;
    } else if (t.startsWith('<!--', i)) {
      const e = t.indexOf('-->', i + 4);
      if (e < 0) return false;
      i = e + 3;
    } else if (t.startsWith('<!DOCTYPE', i) || t.startsWith('<!doctype', i)) {
      // Skip to the closing '>' that is not inside an internal subset [ ... ].
      let j = i + 9;
      let depth = 0;
      while (j < n) {
        const d = t.charCodeAt(j);
        if (d === 0x5b) depth++;
        else if (d === 0x5d) depth--;
        else if (d === 0x3e && depth <= 0) break;
        j++;
      }
      if (j >= n) return false;
      i = j + 1;
    } else {
      if (!t.startsWith('<svg', i)) return false;
      const after = t.charCodeAt(i + 4);
      return Number.isNaN(after) || after === 0x20 || after === 0x09 || after === 0x0a || after === 0x0d || after === 0x3e || after === 0x2f;
    }
  }
  return false;
}

/** Identify an image / figure file by its magic number (or leading markup for SVG). */
export function sniffImageType(bytes: Uint8Array): SniffedImageType {
  if (!bytes || bytes.length < 2) return null;
  if (isPng(bytes)) return 'png';
  if (isJpeg(bytes)) return 'jpeg';
  if (isTiff(bytes)) return 'tiff';
  if (startsWithAscii(bytes, 0, 'GIF87a') || startsWithAscii(bytes, 0, 'GIF89a')) return 'gif';
  if (startsWithAscii(bytes, 0, 'RIFF') && startsWithAscii(bytes, 8, 'WEBP')) return 'webp';
  if (bytes[0] === 0x42 && bytes[1] === 0x4d && bytes.length >= 26) {
    const dib = bytes[14] | (bytes[15] << 8) | (bytes[16] << 16) | (bytes[17] << 24);
    if ([12, 16, 40, 52, 56, 64, 108, 124].includes(dib)) return 'bmp';
  }
  if (bytes.length >= 4 && bytes[0] === 0xc5 && bytes[1] === 0xd0 && bytes[2] === 0xd3 && bytes[3] === 0xc6) return 'eps';
  // Windows metafile: a header record (type 1) with the signature " EMF".
  if (bytes.length >= 88 && bytes[0] === 1 && bytes[1] === 0 && startsWithAscii(bytes, 40, ' EMF')) return 'emf';
  let p = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) p = 3;
  while (p < bytes.length && p < 1024 && (bytes[p] === 0x20 || bytes[p] === 0x09 || bytes[p] === 0x0a || bytes[p] === 0x0d)) p++;
  if (startsWithAscii(bytes, p, '%PDF-')) return 'pdf';
  if (startsWithAscii(bytes, p, '%!PS')) return 'eps';
  if (looksLikeSvg(bytes)) return 'svg';
  return null;
}

/**
 * Header-only probe: type and pixel dimensions without decoding pixel data. PNG, JPEG and TIFF are
 * supported (GIF, WebP and BMP dimensions are read too). Returns null for unknown or vector types.
 */
export function readImageInfo(bytes: Uint8Array): { type: SniffedImageType; width: number; height: number } | null {
  const type = sniffImageType(bytes);
  let size: { width: number; height: number } | null = null;
  switch (type) {
    case 'png':
      size = readPngSize(bytes);
      break;
    case 'jpeg':
      size = readJpegSize(bytes);
      break;
    case 'tiff':
      size = readTiffSize(bytes);
      break;
    case 'gif':
      if (bytes.length >= 10) size = { width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) };
      break;
    case 'bmp': {
      const dib = bytes[14] | (bytes[15] << 8);
      if (dib === 12) size = { width: bytes[18] | (bytes[19] << 8), height: bytes[20] | (bytes[21] << 8) };
      else {
        const w = bytes[18] | (bytes[19] << 8) | (bytes[20] << 16) | (bytes[21] << 24);
        const h = bytes[22] | (bytes[23] << 8) | (bytes[24] << 16) | (bytes[25] << 24);
        size = { width: Math.abs(w), height: Math.abs(h) };
      }
      break;
    }
    case 'webp':
      size = readWebpSize(bytes);
      break;
    default:
      return null;
  }
  if (!size || size.width <= 0 || size.height <= 0) return null;
  return { type, width: size.width, height: size.height };
}

function readWebpSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 30) return null;
  if (startsWithAscii(b, 12, 'VP8 ')) {
    return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
  }
  if (startsWithAscii(b, 12, 'VP8L')) {
    const b0 = b[21];
    const b1 = b[22];
    const b2 = b[23];
    const b3 = b[24];
    return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
  }
  if (startsWithAscii(b, 12, 'VP8X')) {
    return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  }
  return null;
}

/**
 * Decode any supported raster (PNG, JPEG, TIFF first page) to 8-bit RGBA. Throws a descriptive Error
 * for vector formats (SVG / PDF / EPS — embed those as vectors instead) and unsupported rasters.
 */
export function decodeImage(bytes: Uint8Array): DecodedImage {
  const type = sniffImageType(bytes);
  switch (type) {
    case 'png':
      return decodePng(bytes);
    case 'jpeg':
      return decodeJpeg(bytes);
    case 'tiff':
      return decodeTiff(bytes);
    case 'svg':
    case 'pdf':
    case 'eps':
    case 'emf':
      throw new Error(`${type.toUpperCase()} is a vector format and cannot be decoded to pixels here — place it as a vector graphic instead`);
    case 'gif':
    case 'webp':
    case 'bmp':
      throw new Error(`${type.toUpperCase()} images are not supported by the built-in decoder — convert to PNG, JPEG or TIFF`);
    default:
      throw new Error(
        `Unrecognised image format — supported raster formats are PNG, JPEG and TIFF (max ${MAX_IMAGE_PIXELS / 1e6} MP)`,
      );
  }
}
export {
  autoChannelRange,
  channelStats,
  channelTop,
  decodePngSamples,
  encodeGreyPng,
  encodeRgbPng,
  maxProjection,
  mergeChannelsRgba,
  simulateColourVision,
  singleChannelRgba,
  splitRgba,
  type ChannelLayer,
  type ChannelSamples,
  type ChannelStats,
  type ColourVision,
  type GreyImage,
  type PngSamples,
} from './channels.js';
export { encodeImageJTiff, type ImageJChannelOut, type ImageJTiffOptions } from './tiff-imagej.js';
export {
  autoStackRange,
  frameIntervalFromMetadata,
  frameStripRgba,
  readStackFrames,
  readStackInfo,
  type StackFrames,
  type StackInfo,
} from './frame-stack.js';
