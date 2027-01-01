/**
 * Pure-TypeScript Vector PDF 1.4 Exporter for `SceneDocument`.
 *
 * Zero external PDF dependencies, works identically in Browser, Tauri, CLI, and MCP.
 * Features:
 * - Exact physical mm MediaBox (`mm * 72 / 25.4` pt)
 * - Native PDF vector paths, cubic/quadratic Bezier curves, dashed lines, square/round caps
 * - PDF `ExtGState` alpha/opacity dictionary (`/ca` fill alpha, `/CA` stroke alpha) so
 *   confidence bands and SuperPlot technical dots stay cleanly translucent in Illustrator/Preview
 * - Standard Type1 Helvetica (`/F1`), Helvetica-Bold (`/F2`), Helvetica-Oblique (`/F3`) live text
 *   with WinAnsiEncoding, Greek letters and mathematical signs from the standard Symbol font, real
 *   subscripts and superscripts (`text-runs.ts`), and arbitrary text rotation (Y-axis title)
 * - Raster pictures (`image` nodes) as image XObjects at full resolution: JPEG bytes are passed
 *   through unchanged (`/DCTDecode`, grey / RGB / CMYK from the SOF header), PNG (and anything else
 *   the built-in decoders read) becomes `/FlateDecode` RGB or grey with an `/SMask` when any pixel
 *   is translucent. Identical `href`s share one XObject. `sourceRect` crops via a clip.
 * - Imported vector diagrams (`vector` nodes) through `vectorNodeToPdfOps` (`vector-pdf.ts`); this
 *   writer is its `PdfResourceSink` (images, alpha states, shadings, luminosity soft masks for
 *   gradient stop opacity, and extra standard-14 fonts next to `/F1`–`/F3`).
 *
 * The file is assembled as bytes (objects may carry binary streams) with an exact xref table.
 * The page's drawing commands are Flate-compressed (`/Filter /FlateDecode`), like the pictures.
 */

import { zlibSync } from 'fflate';
import {
  MM_TO_PT,
  type SceneDocument,
  type SceneImageNode,
  type SceneNode,
  type SceneStyle,
  pushAll,
} from '@sigcurve/stat-core';
import { hexToRgb } from '../catalogs/palettes.js';
import { decodeImage, parseDataUri } from '../image/index.js';
import { bakeSceneImageLevels } from './raster.js';
import { standardTextWidth } from './standard-font-widths.js';
import { fontRuns, fontRunsWidth, pdfTextObject, withoutAccent, type TextWidth } from './text-runs.js';
import {
  pdfAlphaShadingDictionary,
  pdfShadingDictionary,
  standardFontName,
  vectorNodeToPdfOps,
  type PdfResourceSink,
  type PdfShading,
} from './vector-pdf.js';

function fmtPdf(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = Math.abs(n) < 1e-6 ? 0 : Math.round(n * 1000) / 1000;
  return Number.isInteger(r) ? String(r) : r.toFixed(3).replace(/\.?0+$/, '');
}

function colorToPdfRgb(color: string | undefined): string {
  if (!color || color === 'none' || color === 'transparent') return '0 0 0';
  const [r, g, b] = hexToRgb(color);
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)}`;
}

/** Typographic characters WinAnsiEncoding has in 0x80–0x9F. */
const WINANSI_EXTRA: Record<number, number> = {
  0x20ac: 0x80, // €
  0x2026: 0x85, // …
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x2122: 0x99, // ™
  0x2212: 0x90, // − (added by TEXT_ENCODING)
};

/** WinAnsiEncoding plus the font's own minus sign, so `−5` and `10⁻⁶` match their digits. */
const TEXT_ENCODING = '/Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [144 /minus] >>';

/**
 * Text as the body of a PDF string in WinAnsiEncoding (Latin-1 plus typographic marks). Greek
 * letters, mathematical signs and small characters never get here: see `fontRuns`.
 */
function encodePdfWinAnsi(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === '\\' || ch === '(' || ch === ')') out += `\\${ch}`;
    else if (code >= 0x20 && code <= 0x7e) out += ch;
    else if (code >= 0xa0 && code <= 0xff) out += `\\${code.toString(8)}`;
    else if (WINANSI_EXTRA[code] !== undefined) out += `\\${WINANSI_EXTRA[code].toString(8)}`;
    else out += withoutAccent(ch).replace(/[\\()]/g, '\\$&') || ' ';
  }
  return out;
}

/** Emit a 4-segment cubic Bezier circle path in PDF space (exact kappa = 0.55228475). */
function circlePathCmds(cxPt: number, cyPt: number, rPt: number): string[] {
  const k = rPt * 0.55228475;
  return [
    `${fmtPdf(cxPt + rPt)} ${fmtPdf(cyPt)} m`,
    `${fmtPdf(cxPt + rPt)} ${fmtPdf(cyPt + k)} ${fmtPdf(cxPt + k)} ${fmtPdf(cyPt + rPt)} ${fmtPdf(cxPt)} ${fmtPdf(cyPt + rPt)} c`,
    `${fmtPdf(cxPt - k)} ${fmtPdf(cyPt + rPt)} ${fmtPdf(cxPt - rPt)} ${fmtPdf(cyPt + k)} ${fmtPdf(cxPt - rPt)} ${fmtPdf(cyPt)} c`,
    `${fmtPdf(cxPt - rPt)} ${fmtPdf(cyPt - k)} ${fmtPdf(cxPt - k)} ${fmtPdf(cyPt - rPt)} ${fmtPdf(cxPt)} ${fmtPdf(cyPt - rPt)} c`,
    `${fmtPdf(cxPt + k)} ${fmtPdf(cyPt - rPt)} ${fmtPdf(cxPt + rPt)} ${fmtPdf(cyPt - k)} ${fmtPdf(cxPt + rPt)} ${fmtPdf(cyPt)} c`,
    'h',
  ];
}

// ---------------------------------------------------------------------------
// Embedded raster pictures
// ---------------------------------------------------------------------------

/** What a PDF / PostScript writer needs to embed a JPEG unchanged (DCTDecode pass-through). */
export interface JpegPassThroughInfo {
  width: number;
  height: number;
  /** 1 = grey, 3 = YCbCr / RGB, 4 = CMYK / YCCK. */
  components: 1 | 3 | 4;
  /** An Adobe APP14 marker is present (4-component data is then stored inverted). */
  adobe: boolean;
  /**
   * Three components stored as plain RGB (component ids 'R','G','B', no JFIF / Adobe marker):
   * the filter needs `/ColorTransform 0`, otherwise it would apply YCbCr→RGB.
   */
  plainRgb: boolean;
  /** Progressive (SOF2): PDF ≥ 1.3 reads it; PostScript needs LanguageLevel 3 for it. */
  progressive: boolean;
}

/**
 * Header scan for JPEG pass-through. Returns null unless the stream is an 8-bit Huffman baseline,
 * extended or progressive JPEG (SOF0/1/2) with 1, 3 or 4 components and a known size — exactly
 * what PDF 1.4 `/DCTDecode` and the PostScript Level 2 `DCTDecode` filter accept. Anything else
 * (lossless, arithmetic, 12-bit, DNL height) must be decoded and re-encoded by the caller.
 */
export function readJpegPassThroughInfo(bytes: Uint8Array): JpegPassThroughInfo | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const startsWith = (at: number, text: string): boolean => {
    if (at + text.length > bytes.length) return false;
    for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
    return true;
  };
  let adobe = false;
  let jfif = false;
  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) {
      pos++;
      continue;
    }
    const marker = bytes[pos + 1];
    if (marker === 0xff) {
      pos++;
      continue;
    }
    pos += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null; // no frame header before the image data
    const length = (bytes[pos] << 8) | bytes[pos + 1];
    if (length < 2 || pos + length > bytes.length) return null;
    if (marker === 0xe0 && startsWith(pos + 2, 'JFIF\0')) jfif = true;
    if (marker === 0xee && length >= 14 && startsWith(pos + 2, 'Adobe')) adobe = true;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (marker !== 0xc0 && marker !== 0xc1 && marker !== 0xc2) return null;
      if (length < 8) return null;
      const precision = bytes[pos + 2];
      const height = (bytes[pos + 3] << 8) | bytes[pos + 4];
      const width = (bytes[pos + 5] << 8) | bytes[pos + 6];
      const nc = bytes[pos + 7];
      if (precision !== 8 || width <= 0 || height <= 0) return null;
      if (nc !== 1 && nc !== 3 && nc !== 4) return null;
      if (length < 8 + nc * 3) return null;
      const ids = [bytes[pos + 8], bytes[pos + 11], bytes[pos + 14]];
      const plainRgb = nc === 3 && !adobe && !jfif && ids[0] === 0x52 && ids[1] === 0x47 && ids[2] === 0x42;
      return { width, height, components: nc, adobe, plainRgb, progressive: marker === 0xc2 };
    }
    pos += length;
  }
  return null;
}

/** A picture ready to be written as a PDF image XObject (no resampling). */
interface PdfImagePayload {
  width: number;
  height: number;
  colorSpace: '/DeviceGray' | '/DeviceRGB' | '/DeviceCMYK';
  /** Extra dictionary entries (`/Decode`, `/DecodeParms`), each with a leading space. */
  extra: string;
  filter: '/DCTDecode' | '/FlateDecode';
  data: Uint8Array;
  /** Flate-compressed 8-bit soft mask, or null when the picture is opaque. */
  alpha: Uint8Array | null;
}

/**
 * Turn a `data:` URI into image XObject data: JPEG bytes pass through, everything the built-in
 * decoders read (PNG, other JPEG flavours, TIFF) is decoded and Flate-compressed (grey when every
 * pixel is neutral). Null when the bytes cannot be read.
 */
function pdfImagePayload(href: string): PdfImagePayload | null {
  const parsed = parseDataUri(href);
  if (!parsed || parsed.bytes.length === 0) return null;
  const bytes = parsed.bytes;
  const jpeg = readJpegPassThroughInfo(bytes);
  if (jpeg) {
    let extra = '';
    if (jpeg.components === 4 && jpeg.adobe) extra += ' /Decode [1 0 1 0 1 0 1 0]';
    if (jpeg.plainRgb) extra += ' /DecodeParms << /ColorTransform 0 >>';
    return {
      width: jpeg.width,
      height: jpeg.height,
      colorSpace: jpeg.components === 1 ? '/DeviceGray' : jpeg.components === 3 ? '/DeviceRGB' : '/DeviceCMYK',
      extra,
      filter: '/DCTDecode',
      data: bytes,
      alpha: null,
    };
  }
  let img: { width: number; height: number; rgba: Uint8Array };
  try {
    img = decodeImage(bytes);
  } catch {
    return null;
  }
  const n = img.width * img.height;
  const rgba = img.rgba;
  if (!(n > 0) || rgba.length < n * 4) return null;
  let gray = true;
  let opaque = true;
  for (let i = 0; i < n && (gray || opaque); i++) {
    const o = i * 4;
    if (gray && (rgba[o] !== rgba[o + 1] || rgba[o] !== rgba[o + 2])) gray = false;
    if (opaque && rgba[o + 3] !== 255) opaque = false;
  }
  const color = new Uint8Array(n * (gray ? 1 : 3));
  if (gray) {
    for (let i = 0; i < n; i++) color[i] = rgba[i * 4];
  } else {
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      color[o] = rgba[i * 4];
      color[o + 1] = rgba[i * 4 + 1];
      color[o + 2] = rgba[i * 4 + 2];
    }
  }
  let alpha: Uint8Array | null = null;
  if (!opaque) {
    const a = new Uint8Array(n);
    for (let i = 0; i < n; i++) a[i] = rgba[i * 4 + 3];
    alpha = zlibSync(a, { level: 6 });
  }
  return {
    width: img.width,
    height: img.height,
    colorSpace: gray ? '/DeviceGray' : '/DeviceRGB',
    extra: '',
    filter: '/FlateDecode',
    data: zlibSync(color, { level: 6 }),
    alpha,
  };
}

/**
 * Placement of a scene picture: the whole image's rectangle in mm such that `sourceRect` (pixels,
 * default the full image) lands exactly on the node rectangle, plus whether that is a crop (the
 * caller then clips to the node rectangle). Null for degenerate nodes. Mirrors the SVG renderer.
 */
export function sceneImagePlacement(
  node: SceneImageNode,
): { x: number; y: number; width: number; height: number; cropped: boolean } | null {
  const vals = [node.x, node.y, node.width, node.height, node.pixelWidth, node.pixelHeight];
  if (!vals.every((v) => Number.isFinite(v))) return null;
  if (!(node.pixelWidth > 0 && node.pixelHeight > 0 && node.width > 0 && node.height > 0)) return null;
  const src = node.sourceRect ?? { x: 0, y: 0, width: node.pixelWidth, height: node.pixelHeight };
  if (![src.x, src.y, src.width, src.height].every((v) => Number.isFinite(v))) return null;
  if (!(src.width > 0 && src.height > 0)) return null;
  const kx = node.width / src.width;
  const ky = node.height / src.height;
  const cropped =
    src.x > 1e-6 ||
    src.y > 1e-6 ||
    src.x + src.width < node.pixelWidth - 1e-6 ||
    src.y + src.height < node.pixelHeight - 1e-6;
  return {
    x: node.x - src.x * kx,
    y: node.y - src.y * ky,
    width: node.pixelWidth * kx,
    height: node.pixelHeight * ky,
    cropped,
  };
}

/** Half-size of the soft-mask group's `/BBox` (shading space; the mask is clipped by the path anyway). */
const SOFT_MASK_EXTENT = 32767;

interface PdfObjectBody {
  dict: string;
  stream?: Uint8Array;
  /** Write an end-of-line before `endstream` (not counted in /Length). Default true. */
  streamEol?: boolean;
}

/** An opacity with two to four digits. */
const alphaText = (a: number): string => a.toFixed(4).replace(/0{1,2}$/, '');

/** The page's drawing commands as a Flate-compressed stream (the same zlib call as the pictures). */
function compressedContentObject(content: Uint8Array): PdfObjectBody {
  const data = zlibSync(content, { level: 6 });
  return { dict: `<< /Filter /FlateDecode /Length ${data.length} >>`, stream: data };
}

/** Resource object created while writing the page; numbered after the ExtGState objects. */
interface PdfExtraObject {
  dict: (ref: (index: number) => string) => string;
  stream?: Uint8Array;
}

export interface PdfExportOptions {
  /**
   * Internal, for tests and for reading a file by eye: false writes the page's drawing commands
   * as plain text instead of Flate-compressed. Everything else in the file stays the same.
   * Default true.
   */
  compressContent?: boolean;
}

/**
 * Export a `SceneDocument` to a standards-compliant Vector PDF 1.4 `Uint8Array`.
 */
export function exportSceneToPdf(docIn: SceneDocument, options: PdfExportOptions = {}): Uint8Array {
  const doc = bakeSceneImageLevels(docIn);
  const widthPt = doc.widthMm * MM_TO_PT;
  const heightPt = doc.heightMm * MM_TO_PT;

  const toX = (xMm: number) => xMm * MM_TO_PT;
  // PDF origin is bottom-left; SceneGraph origin is top-left
  const toY = (yMm: number) => heightPt - yMm * MM_TO_PT;

  const clipMap = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const c of doc.clips ?? []) {
    clipMap.set(c.id, c);
  }

  // Track unique alpha graphics states for ExtGState dictionary
  const gsMap = new Map<string, { name: string; ca: number; CA: number }>();

  const getGsName = (ca: number, CA: number): string | null => {
    // four digits: one layer of a soft edge is only a few hundredths dark
    const rca = Math.round(Math.max(0, Math.min(1, ca)) * 10000) / 10000;
    const rCA = Math.round(Math.max(0, Math.min(1, CA)) * 10000) / 10000;
    if (rca >= 0.999 && rCA >= 0.999) return null;
    const key = `${alphaText(rca)}_${alphaText(rCA)}`;
    let entry = gsMap.get(key);
    if (!entry) {
      entry = { name: `GS${gsMap.size + 1}`, ca: rca, CA: rCA };
      gsMap.set(key, entry);
    }
    return entry.name;
  };

  // Resource objects for pictures and vector diagrams (numbered after the ExtGStates at the end).
  const enc = new TextEncoder();
  const extras: PdfExtraObject[] = [];
  const addExtra = (obj: PdfExtraObject): number => extras.push(obj) - 1;

  const xobjects: Array<{ name: string; index: number }> = [];
  const imageByHref = new Map<string, { name: string; ok: boolean }>();
  let emptyForm: { name: string; ok: boolean } | null = null;
  /** Image XObject for a data URI (one per distinct href); an empty form when it cannot be read. */
  const imageXObject = (href: string): { name: string; ok: boolean } => {
    const hit = imageByHref.get(href);
    if (hit) return hit;
    const payload = pdfImagePayload(href);
    let res: { name: string; ok: boolean };
    if (payload) {
      const { width, height, alpha } = payload;
      const smask = alpha
        ? addExtra({
            dict: () =>
              `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${alpha.length} >>`,
            stream: alpha,
          })
        : -1;
      const index = addExtra({
        dict: (ref) =>
          `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${payload.colorSpace} /BitsPerComponent 8${payload.extra}${smask >= 0 ? ` /SMask ${ref(smask)}` : ''} /Filter ${payload.filter} /Length ${payload.data.length} >>`,
        stream: payload.data,
      });
      res = { name: `Im${xobjects.length + 1}`, ok: true };
      xobjects.push({ name: res.name, index });
    } else {
      if (!emptyForm) {
        const index = addExtra({
          dict: () => '<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] /Length 0 >>',
          stream: new Uint8Array(0),
        });
        emptyForm = { name: `Im${xobjects.length + 1}`, ok: false };
        xobjects.push({ name: emptyForm.name, index });
      }
      res = emptyForm;
    }
    imageByHref.set(href, res);
    return res;
  };

  const shadings: Array<{ name: string; index: number }> = [];
  const shadingByDict = new Map<string, string>();
  const softMasks: Array<{ name: string; index: number }> = [];
  const softMaskByDict = new Map<string, string>();
  const extraFonts = new Map<string, { name: string; index: number }>();
  const BASE_FONTS: Record<string, string> = { Helvetica: 'F1', 'Helvetica-Bold': 'F2', 'Helvetica-Oblique': 'F3' };

  const sink: PdfResourceSink = {
    image: (req) => imageXObject(req.href).name,
    alpha: (fillAlpha, strokeAlpha) => getGsName(fillAlpha, strokeAlpha),
    shading: (def: PdfShading) => {
      const dict = pdfShadingDictionary(def);
      let name = shadingByDict.get(dict);
      if (!name) {
        name = `Sh${shadings.length + 1}`;
        shadings.push({ name, index: addExtra({ dict: () => dict }) });
        shadingByDict.set(dict, name);
      }
      return name;
    },
    softMaskForShading: (def, alphaStops) => {
      const dict = pdfAlphaShadingDictionary(def, alphaStops);
      let name = softMaskByDict.get(dict);
      if (!name) {
        // Luminosity mask: a DeviceGray transparency group painting the stop-opacity shading.
        const shIndex = addExtra({ dict: () => dict });
        const content = enc.encode('/Sh0 sh\n');
        const e = SOFT_MASK_EXTENT;
        const formIndex = addExtra({
          dict: (ref) =>
            `<< /Type /XObject /Subtype /Form /BBox [${-e} ${-e} ${e} ${e}] /Group << /S /Transparency /CS /DeviceGray >> /Resources << /Shading << /Sh0 ${ref(shIndex)} >> >> /Length ${content.length} >>`,
          stream: content,
        });
        name = `SM${softMasks.length + 1}`;
        softMasks.push({
          name,
          index: addExtra({ dict: (ref) => `<< /Type /ExtGState /SMask << /Type /Mask /S /Luminosity /G ${ref(formIndex)} >> >>` }),
        });
        softMaskByDict.set(dict, name);
      }
      return name;
    },
    font: (weight, style, family) => {
      const base = standardFontName(weight, style, family);
      const builtIn = BASE_FONTS[base];
      if (builtIn) return builtIn;
      let entry = extraFonts.get(base);
      if (!entry) {
        entry = {
          name: `F${4 + extraFonts.size}`,
          index: addExtra({ dict: () => `<< /Type /Font /Subtype /Type1 /BaseFont /${base} ${TEXT_ENCODING} >>` }),
        };
        extraFonts.set(base, entry);
      }
      return entry.name;
    },
    symbolFont: () => {
      let entry = extraFonts.get('Symbol');
      if (!entry) {
        entry = { name: `F${4 + extraFonts.size}`, index: addExtra({ dict: () => '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>' }) };
        extraFonts.set('Symbol', entry);
      }
      return entry.name;
    },
    encodeText: encodePdfWinAnsi,
  };

  const cmds: string[] = [];

  /** `x y w h re W n` for a document clip rectangle, in the frame offset by (ox, oy) mm. */
  const clipRectOps = (clipId: string | undefined, ox: number, oy: number): string | null => {
    const c = clipId ? clipMap.get(clipId) : undefined;
    if (!c) return null;
    return `${fmtPdf(toX(c.x + ox))} ${fmtPdf(toY(c.y + oy + c.height))} ${fmtPdf(c.width * MM_TO_PT)} ${fmtPdf(c.height * MM_TO_PT)} re W n`;
  };

  const emitImageNode = (node: SceneImageNode, ox: number, oy: number, parentOpacity: number): void => {
    const place = sceneImagePlacement(node);
    if (!place || !node.href) return;
    const alpha = Math.max(0, Math.min(1, node.opacity ?? 1)) * parentOpacity;
    if (!(alpha > 0)) return;
    const img = imageXObject(node.href);
    if (!img.ok) return;
    cmds.push('q');
    const clip = clipRectOps(node.clipId, ox, oy);
    if (clip) cmds.push(clip);
    if (place.cropped) {
      cmds.push(
        `${fmtPdf(toX(node.x + ox))} ${fmtPdf(toY(node.y + oy + node.height))} ${fmtPdf(node.width * MM_TO_PT)} ${fmtPdf(node.height * MM_TO_PT)} re W n`,
      );
    }
    const gsName = getGsName(alpha, alpha);
    if (gsName) cmds.push(`/${gsName} gs`);
    // Unit square → image rectangle (PDF images put their first row at the top).
    cmds.push(
      `${fmtPdf(place.width * MM_TO_PT)} 0 0 ${fmtPdf(place.height * MM_TO_PT)} ${fmtPdf(toX(place.x + ox))} ${fmtPdf(toY(place.y + oy + place.height))} cm`,
    );
    cmds.push(`/${img.name} Do`);
    cmds.push('Q');
  };

  // Optional opaque canvas background
  if (doc.backgroundColor && doc.backgroundColor !== 'none' && doc.backgroundColor !== 'transparent') {
    cmds.push(`${colorToPdfRgb(doc.backgroundColor)} rg 0 0 ${fmtPdf(widthPt)} ${fmtPdf(heightPt)} re f`);
  }

  /** The resource dictionary of the page, or of a group on it: then with the first `forms` pictures and groups only. */
  const resourcesText = (ref: (index: number) => string, forms: number): string => {
    const states = [...[...gsMap.values()].map((gs, i) => `/${gs.name} ${8 + i} 0 R`), ...softMasks.map((sm) => `/${sm.name} ${ref(sm.index)}`)];
    const list = (key: string, entries: readonly { name: string; index: number }[]): string => (entries.length ? ` /${key} << ${entries.map((x) => `/${x.name} ${ref(x.index)}`).join(' ')} >>` : '');
    const fonts = [...extraFonts.values()].map((f) => ` /${f.name} ${ref(f.index)}`).join('');
    return `<< /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R${fonts} >>${states.length ? ` /ExtGState << ${states.join(' ')} >>` : ''}${list('XObject', xobjects.slice(0, forms))}${list('Shading', shadings)} >>`;
  };
  /**
   * Something that is see-through as a whole, as SVG does it: what `draw` writes is painted at full strength in a
   * group of its own, and the group is see-through. So its pieces do not show through one another.
   */
  const asOneGroup = (opacity: number, draw: () => void): void => {
    if (!(opacity > 0)) return;
    const from = cmds.length;
    draw();
    const inner = cmds.splice(from);
    if (inner.length === 0) return;
    const body = compressedContentObject(enc.encode(`${inner.join('\n')}\n`));
    const forms = xobjects.length;
    const index = addExtra({
      dict: (ref) => `<< /Type /XObject /Subtype /Form /BBox [0 0 ${fmtPdf(widthPt)} ${fmtPdf(heightPt)}] /Group << /S /Transparency /CS /DeviceRGB /I true >> /Resources ${resourcesText(ref, forms)} ${body.dict.slice(3)}`,
      stream: body.stream,
    });
    const name = `Fm${forms + 1}`;
    xobjects.push({ name, index });
    const gs = getGsName(opacity, opacity);
    cmds.push(gs ? `q /${gs} gs /${name} Do Q` : `/${name} Do`);
  };

  const applyStyleAndPaint = (
    style: SceneStyle,
    defaultFill: string | undefined,
    emitPath: () => void,
    clipId: string | undefined,
    parentOpacity: number,
    offsetXMm = 0,
    offsetYMm = 0,
    asOne = false,
  ): void => {
    const fill = style.fill ?? defaultFill;
    const hasFill = Boolean(fill && fill !== 'none' && fill !== 'transparent');
    const hasStroke = Boolean(style.stroke && style.stroke !== 'none' && style.stroke !== 'transparent');
    if (!hasFill && !hasStroke) return;

    const baseOp = (style.opacity ?? 1) * parentOpacity;
    if (asOne && hasFill && hasStroke && baseOp < 0.9995) {
      // See-through as a whole, as SVG does it. The fill and the line are painted at full strength in a group of
      // their own and the group is see-through: some viewers lay the line over the fill a second time otherwise.
      asOneGroup(baseOp, () => applyStyleAndPaint({ ...style, opacity: 1 }, defaultFill, emitPath, clipId, 1, offsetXMm, offsetYMm));
      return;
    }
    const fillAlpha = baseOp * (style.fillOpacity ?? 1);
    const strokeAlpha = baseOp * (style.strokeOpacity ?? 1);
    const gsName = getGsName(hasFill ? fillAlpha : 1, hasStroke ? strokeAlpha : 1);

    cmds.push('q');
    if (clipId && clipMap.has(clipId)) {
      const c = clipMap.get(clipId)!;
      cmds.push(
        `${fmtPdf(toX(c.x + offsetXMm))} ${fmtPdf(toY(c.y + offsetYMm + c.height))} ${fmtPdf(c.width * MM_TO_PT)} ${fmtPdf(c.height * MM_TO_PT)} re W n`,
      );
    }
    if (gsName) {
      cmds.push(`/${gsName} gs`);
    }
    if (hasFill) {
      cmds.push(`${colorToPdfRgb(fill)} rg`);
    }
    if (hasStroke) {
      cmds.push(`${colorToPdfRgb(style.stroke)} RG`);
      cmds.push(`${fmtPdf((style.strokeWidth ?? 0.25) * MM_TO_PT)} w`);
      if (style.strokeLinecap === 'round') cmds.push('1 J');
      else if (style.strokeLinecap === 'square') cmds.push('2 J');
      else cmds.push('0 J');
      if (style.strokeLinejoin === 'round') cmds.push('1 j');
      else if (style.strokeLinejoin === 'bevel') cmds.push('2 j');
      else cmds.push('0 j');
      if (style.strokeDasharray && style.strokeDasharray.length > 0) {
        const dashPt = style.strokeDasharray.map((d) => fmtPdf(d * MM_TO_PT)).join(' ');
        cmds.push(`[${dashPt}] 0 d`);
      }
    }

    emitPath();

    if (hasFill && hasStroke) cmds.push('B');
    else if (hasFill) cmds.push('f');
    else cmds.push('S');
    cmds.push('Q');
  };

  const emitNode = (node: SceneNode, offsetXMm: number, offsetYMm: number, parentOpacity: number): void => {
    switch (node.kind) {
      case 'rect': {
        applyStyleAndPaint(
          node,
          undefined,
          () => {
            const rx = toX(node.x + offsetXMm);
            const ry = toY(node.y + offsetYMm + node.height);
            const rw = node.width * MM_TO_PT;
            const rh = node.height * MM_TO_PT;
            cmds.push(`${fmtPdf(rx)} ${fmtPdf(ry)} ${fmtPdf(rw)} ${fmtPdf(rh)} re`);
          },
          node.clipId,
          parentOpacity,
          offsetXMm,
          offsetYMm,
        );
        break;
      }
      case 'line': {
        applyStyleAndPaint(
          node,
          undefined,
          () => {
            cmds.push(
              `${fmtPdf(toX(node.x1 + offsetXMm))} ${fmtPdf(toY(node.y1 + offsetYMm))} m ${fmtPdf(toX(node.x2 + offsetXMm))} ${fmtPdf(toY(node.y2 + offsetYMm))} l`,
            );
          },
          node.clipId,
          parentOpacity,
          offsetXMm,
          offsetYMm,
        );
        break;
      }
      case 'circle': {
        applyStyleAndPaint(
          node,
          '#111114',
          () => {
            const cxPt = toX(node.cx + offsetXMm);
            const cyPt = toY(node.cy + offsetYMm);
            const rPt = node.r * MM_TO_PT;
            pushAll(cmds, circlePathCmds(cxPt, cyPt, rPt));
          },
          node.clipId,
          parentOpacity,
          offsetXMm,
          offsetYMm,
        );
        break;
      }
      case 'polyline': {
        if (node.points.length < 2) break;
        applyStyleAndPaint(
          node,
          undefined,
          () => {
            const [x0, y0] = node.points[0];
            cmds.push(`${fmtPdf(toX(x0 + offsetXMm))} ${fmtPdf(toY(y0 + offsetYMm))} m`);
            for (let i = 1; i < node.points.length; i++) {
              const [px, py] = node.points[i];
              cmds.push(`${fmtPdf(toX(px + offsetXMm))} ${fmtPdf(toY(py + offsetYMm))} l`);
            }
          },
          node.clipId,
          parentOpacity,
          offsetXMm,
          offsetYMm,
        );
        break;
      }
      case 'polygon': {
        if (node.points.length < 3) break;
        applyStyleAndPaint(
          node,
          undefined,
          () => {
            const [x0, y0] = node.points[0];
            cmds.push(`${fmtPdf(toX(x0 + offsetXMm))} ${fmtPdf(toY(y0 + offsetYMm))} m`);
            for (let i = 1; i < node.points.length; i++) {
              const [px, py] = node.points[i];
              cmds.push(`${fmtPdf(toX(px + offsetXMm))} ${fmtPdf(toY(py + offsetYMm))} l`);
            }
            cmds.push('h');
          },
          node.clipId,
          parentOpacity,
          offsetXMm,
          offsetYMm,
        );
        break;
      }
      case 'path': {
        if (node.commands.length === 0) break;
        applyStyleAndPaint(
          node,
          undefined,
          () => {
            let curX = 0;
            let curY = 0;
            for (const c of node.commands) {
              if (c.op === 'M') {
                curX = c.x;
                curY = c.y;
                cmds.push(`${fmtPdf(toX(c.x + offsetXMm))} ${fmtPdf(toY(c.y + offsetYMm))} m`);
              } else if (c.op === 'L') {
                curX = c.x;
                curY = c.y;
                cmds.push(`${fmtPdf(toX(c.x + offsetXMm))} ${fmtPdf(toY(c.y + offsetYMm))} l`);
              } else if (c.op === 'C') {
                curX = c.x;
                curY = c.y;
                cmds.push(
                  `${fmtPdf(toX(c.x1 + offsetXMm))} ${fmtPdf(toY(c.y1 + offsetYMm))} ${fmtPdf(toX(c.x2 + offsetXMm))} ${fmtPdf(toY(c.y2 + offsetYMm))} ${fmtPdf(toX(c.x + offsetXMm))} ${fmtPdf(toY(c.y + offsetYMm))} c`,
                );
              } else if (c.op === 'Q') {
                // Elevate quadratic Bezier to cubic Bezier
                const cp1x = curX + (2 / 3) * (c.x1 - curX);
                const cp1y = curY + (2 / 3) * (c.y1 - curY);
                const cp2x = c.x + (2 / 3) * (c.x1 - c.x);
                const cp2y = c.y + (2 / 3) * (c.y1 - c.y);
                curX = c.x;
                curY = c.y;
                cmds.push(
                  `${fmtPdf(toX(cp1x + offsetXMm))} ${fmtPdf(toY(cp1y + offsetYMm))} ${fmtPdf(toX(cp2x + offsetXMm))} ${fmtPdf(toY(cp2y + offsetYMm))} ${fmtPdf(toX(c.x + offsetXMm))} ${fmtPdf(toY(c.y + offsetYMm))} c`,
                );
              } else if (c.op === 'Z') {
                cmds.push('h');
              }
            }
          },
          node.clipId,
          parentOpacity,
          offsetXMm,
          offsetYMm,
          true,
        );
        break;
      }
      case 'text': {
        if (!node.text) break;
        const isBold =
          node.fontWeight === 'bold' ||
          (typeof node.fontWeight === 'number' && node.fontWeight >= 600);
        const isItalic = node.fontStyle === 'italic';
        const weight = isBold ? 'bold' : 'normal';
        const runs = fontRuns(node.text, '−');
        // in the standard font of its family (Helvetica, Times or Courier), measured with the widths of that font
        const family = node.fontFamily;
        const textWidth: TextWidth = (t, pt, italic, bold) => standardTextWidth(t, pt, standardFontName(isBold || bold ? 'bold' : 'normal', isItalic || italic ? 'italic' : 'normal', family));
        const sizePt = Math.max(2, node.fontSizePt);
        const textW = fontRunsWidth(runs, sizePt, textWidth);

        let localDx = 0;
        if (node.textAnchor === 'middle') localDx = -textW / 2;
        else if (node.textAnchor === 'end') localDx = -textW;

        let localDy = 0;
        if (node.dominantBaseline === 'central' || node.dominantBaseline === 'middle') {
          localDy = -sizePt * 0.32;
        } else if (node.dominantBaseline === 'hanging') {
          localDy = -sizePt * 0.78;
        }

        const axPt = toX(node.x + offsetXMm);
        const ayPt = toY(node.y + offsetYMm);
        // SVG clockwise rotateDeg corresponds to counter-clockwise -rotateDeg in PDF bottom-left space
        const rad = -((node.rotateDeg ?? 0) * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const tx = axPt + localDx * cos - localDy * sin;
        const ty = ayPt + localDx * sin + localDy * cos;

        const alpha = (node.opacity ?? 1) * parentOpacity;
        const gsName = getGsName(alpha, alpha);

        cmds.push('q');
        if (gsName) cmds.push(`/${gsName} gs`);
        const rgb = colorToPdfRgb(node.fill ?? '#111114');
        cmds.push(`${rgb} rg`);
        cmds.push(
          pdfTextObject(runs, {
            size: sizePt,
            matrix: [cos, sin, -sin, cos, tx, ty],
            font: sink.font(weight, isItalic ? 'italic' : 'normal', family),
            italicFont: () => sink.font(weight, 'italic', family),
            boldFont: () => sink.font('bold', isItalic ? 'italic' : 'normal', family),
            boldItalicFont: () => sink.font('bold', 'italic', family),
            textWidth,
            symbolFont: () => sink.symbolFont(),
            encode: encodePdfWinAnsi,
            fmt: fmtPdf,
            boldRgb: isBold ? rgb : undefined,
            rgb,
            underline: node.underline === true,
          }),
        );
        cmds.push('Q');
        break;
      }
      case 'group': {
        const nextX = offsetXMm + (node.translateX ?? 0);
        const nextY = offsetYMm + (node.translateY ?? 0);
        const nextOp = parentOpacity * (node.opacity ?? 1);
        const hasClip = Boolean(node.clipId && clipMap.has(node.clipId));
        if (hasClip) {
          const c = clipMap.get(node.clipId!)!;
          cmds.push(
            `q ${fmtPdf(toX(c.x + nextX))} ${fmtPdf(toY(c.y + nextY + c.height))} ${fmtPdf(c.width * MM_TO_PT)} ${fmtPdf(c.height * MM_TO_PT)} re W n`,
          );
        }
        for (const ch of node.children) {
          emitNode(ch, nextX, nextY, nextOp);
        }
        if (hasClip) {
          cmds.push('Q');
        }
        break;
      }
      case 'image':
        emitImageNode(node, offsetXMm, offsetYMm, parentOpacity);
        break;
      case 'vector': {
        const whole = Math.max(0, Math.min(1, node.opacity ?? 1)) * parentOpacity;
        const pieces = node.drawing.items ?? [];
        if (whole < 0.9995 && (pieces.length > 1 || pieces[0]?.type === 'group')) {
          asOneGroup(whole, () => emitNode({ ...node, opacity: 1 }, offsetXMm, offsetYMm, 1));
          break;
        }
        const ops = vectorNodeToPdfOps(node, sink, heightPt, offsetXMm, offsetYMm, parentOpacity);
        if (!ops) break;
        const clip = clipRectOps(node.clipId, offsetXMm, offsetYMm);
        if (clip) cmds.push(`q ${clip}`, ops, 'Q');
        else cmds.push(ops);
        break;
      }
    }
  };

  for (const layer of doc.layers) {
    for (const node of layer.nodes) {
      emitNode(node, 0, 0, 1);
    }
  }

  const streamContent = cmds.join('\n') + '\n';
  const streamBytes = enc.encode(streamContent);
  // A figure with many marks is mostly these commands, and they compress several times over.
  const contentObject: PdfObjectBody =
    options.compressContent === false
      ? // The content text already ends with a newline, which is part of the stream.
        { dict: `<< /Length ${streamBytes.length} >>`, stream: streamBytes, streamEol: false }
      : compressedContentObject(streamBytes);

  // Object numbers: 1–7 fixed, ExtGState alpha states from 8, then the resource objects
  // (pictures, shadings, soft masks, extra fonts) in creation order.
  const firstExtraId = 8 + gsMap.size;
  const ref = (index: number): string => `${firstExtraId + index} 0 R`;

  // ExtGState entries, if any alpha states (or soft masks) were used
  const gsObjects = [...gsMap.values()].map((gs): PdfObjectBody => ({ dict: `<< /Type /ExtGState /ca ${alphaText(gs.ca)} /CA ${alphaText(gs.CA)} >>` }));

  const objects: PdfObjectBody[] = [
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      dict: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtPdf(widthPt)} ${fmtPdf(heightPt)}] /Resources ${resourcesText(ref, xobjects.length)} /Contents 7 0 R >>`,
    },
    { dict: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ${TEXT_ENCODING} >>` },
    { dict: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold ${TEXT_ENCODING} >>` },
    { dict: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique ${TEXT_ENCODING} >>` },
    contentObject,
    ...gsObjects,
    ...extras.map((x): PdfObjectBody => ({ dict: x.dict(ref), stream: x.stream })),
  ];

  // Assemble the PDF as bytes with exact byte offsets in the xref table
  const chunks: Uint8Array[] = [];
  let size = 0;
  const put = (bytes: Uint8Array): void => {
    chunks.push(bytes);
    size += bytes.length;
  };
  const putText = (text: string): void => put(enc.encode(text));
  putText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets: number[] = [0];
  objects.forEach((obj, i) => {
    offsets.push(size);
    if (obj.stream) {
      putText(`${i + 1} 0 obj\n${obj.dict}\nstream\n`);
      put(obj.stream);
      putText(obj.streamEol === false ? 'endstream\nendobj\n' : '\nendstream\nendobj\n');
    } else {
      putText(`${i + 1} 0 obj\n${obj.dict}\nendobj\n`);
    }
  });
  const xrefPos = size;
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    tail += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  putText(tail);

  const out = new Uint8Array(size);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
