import { describe, expect, it } from 'vitest';
import { unzlibSync } from 'fflate';
import {
  parseSvgDiagram,
  renderSceneToSvg,
  type SceneDocument,
  type SceneImageNode,
  type SceneNode,
  type SceneVectorNode,
} from '@sigcurve/stat-core';
import { exportSceneToPdf, readJpegPassThroughInfo } from '../src/export/pdf.js';
import { exportSceneToEps } from '../src/export/eps.js';
import { encodeRgbaToPng, exportSceneToPng, rasterizeScene } from '../src/export/raster.js';
import { decodeJpeg, decodePng, parseDataUri } from '../src/image/index.js';
import { importPdfAsVectorDrawing } from '../src/import/pdf-vector.js';
import { pdfPlainText } from './audit-fix-pdf-text.js';

// ---------------------------------------------------------------- fixtures

/** 16×16 baseline JFIF JPEG, solid rgb(30, 160, 90) (Pillow, quality 90). */
const JPEG_RGB_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCXAHExP//Z';
/** 8×8 greyscale JPEG (level 100). */
const JPEG_GRAY_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAAIAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8ANH//2Q==';
/** 8×8 Adobe CMYK JPEG (inverted CMYK, APP14 marker). */
const JPEG_CMYK_B64 =
  '/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwADAgIDAgIDAwMDBAMDBAUIBQUEBAUKBwcGCAwKDAwLCgsLDQ4SEA0OEQ4LCxAWEBETFBUVFQwPFxgWFBgSFBUU/8AAFAgACAAIBEMRAE0RAFkRAEsRAP/EABUAAQEAAAAAAAAAAAAAAAAAAAgJ/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAA4EQwBNAFkASwAAPwCqYeB4qm//2Q==';
/** The RGB JPEG above, progressive. */
const JPEG_PROGRESSIVE_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wgARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAAAAAAAAAFB//aAAwDAQACEAMQAAABlg2Yf//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAQUCH//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEABj8CH//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAT8hH//aAAwDAQACAAMAAAAQD//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Qf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Qf//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAT8QH//Z';

const jpegUri = (b64: string): string => `data:image/jpeg;base64,${b64}`;
const JPEG_BYTES = Buffer.from(JPEG_RGB_B64, 'base64');

/** 4×2 PNG: left half opaque red, right half 50 % blue. */
function alphaPng(): { uri: string; rgba: Uint8Array } {
  const w = 4;
  const h = 2;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (x < 2) rgba.set([255, 0, 0, 255], o);
      else rgba.set([0, 0, 255, 128], o);
    }
  }
  const png = encodeRgbaToPng(w, h, rgba, 72);
  return { uri: `data:image/png;base64,${Buffer.from(png).toString('base64')}`, rgba };
}

/** Opaque 2×1 PNG: left pixel green, right pixel magenta (for crop tests). */
function twoColourPng(): string {
  const png = encodeRgbaToPng(2, 1, new Uint8Array([0, 200, 0, 255, 200, 0, 200, 255]), 72);
  return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
}

function sceneOf(nodes: SceneNode[], extra: Partial<SceneDocument> = {}): SceneDocument {
  return { widthMm: 100, heightMm: 60, backgroundColor: '#ffffff', layers: [{ id: 'annotations', nodes }], ...extra };
}

// ---------------------------------------------------------------- PDF parsing helpers

const latin1 = (b: Uint8Array): string => Buffer.from(b).toString('latin1');

interface PdfObj {
  dict: string;
  stream: Uint8Array | null;
}

/** Verify the xref table (every offset points at "N 0 obj") and return the objects by number. */
function parsePdf(bytes: Uint8Array): Map<number, PdfObj> {
  const text = latin1(bytes);
  const m = /startxref\n(\d+)\n%%EOF\n$/.exec(text);
  expect(m).not.toBeNull();
  const xrefPos = Number(m![1]);
  expect(text.startsWith('xref\n', xrefPos)).toBe(true);
  const lines = text.slice(xrefPos).split('\n');
  const [first, count] = lines[1].split(' ').map(Number);
  expect(first).toBe(0);
  expect(lines[2]).toBe('0000000000 65535 f ');
  const trailerSize = Number(/\/Size (\d+)/.exec(text.slice(xrefPos))![1]);
  expect(trailerSize).toBe(count);
  const objs = new Map<number, PdfObj>();
  for (let i = 1; i < count; i++) {
    const entry = lines[2 + i];
    expect(entry).toMatch(/^\d{10} 00000 n $/);
    const off = Number(entry.slice(0, 10));
    const head = `${i} 0 obj\n`;
    expect(text.startsWith(head, off), `object ${i} at ${off}`).toBe(true);
    const bodyStart = off + head.length;
    const streamAt = text.indexOf('\nstream\n', bodyStart);
    const endobjAt = text.indexOf('\nendobj\n', bodyStart);
    if (streamAt >= 0 && streamAt < endobjAt) {
      const dict = text.slice(bodyStart, streamAt);
      const len = Number(/\/Length (\d+)/.exec(dict)![1]);
      const dataStart = streamAt + '\nstream\n'.length;
      const stream = bytes.subarray(dataStart, dataStart + len);
      expect(text.slice(dataStart + len).startsWith('endstream') || text.slice(dataStart + len).startsWith('\nendstream')).toBe(true);
      objs.set(i, { dict, stream });
    } else {
      objs.set(i, { dict: text.slice(bodyStart, endobjAt), stream: null });
    }
  }
  return objs;
}

function pageContent(objs: Map<number, PdfObj>): string {
  const page = [...objs.values()].find((o) => /\/Type \/Page\b/.test(o.dict))!;
  const id = Number(/\/Contents (\d+) 0 R/.exec(page.dict)![1]);
  const obj = objs.get(id)!;
  const data = /\/FlateDecode/.test(obj.dict) ? unzlibSync(obj.stream!) : obj.stream!;
  return latin1(data);
}

function imageObjects(objs: Map<number, PdfObj>): PdfObj[] {
  return [...objs.values()].filter((o) => /\/Subtype \/Image\b/.test(o.dict));
}

/** Image XObjects that are pictures in their own right (not some other image's /SMask). */
function pictureObjects(objs: Map<number, PdfObj>): PdfObj[] {
  const masks = new Set([...objs.values()].flatMap((o) => [...o.dict.matchAll(/\/SMask (\d+) 0 R/g)].map((m) => Number(m[1]))));
  return [...objs.entries()].filter(([id, o]) => /\/Subtype \/Image\b/.test(o.dict) && !masks.has(id)).map(([, o]) => o);
}

// ---------------------------------------------------------------- PostScript helpers

function ascii85Decode(s: string): Uint8Array {
  const out: number[] = [];
  let group: number[] = [];
  const flush = (g: number[], n: number): void => {
    let v = 0;
    for (const d of g) v = v * 85 + d;
    const b = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...b.slice(0, n));
  };
  for (const ch of s) {
    if (ch === '~') break;
    if (/\s/.test(ch)) continue;
    if (ch === 'z' && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    group.push(ch.charCodeAt(0) - 33);
    if (group.length === 5) {
      flush(group, 4);
      group = [];
    }
  }
  if (group.length > 0) {
    const n = group.length - 1;
    while (group.length < 5) group.push(84);
    flush(group, n);
  }
  return new Uint8Array(out);
}

function runLengthDecode(b: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < b.length) {
    const len = b[i++];
    if (len === 128) break;
    if (len < 128) {
      for (let k = 0; k <= len; k++) out.push(b[i++]);
    } else {
      const v = b[i++];
      for (let k = 0; k < 257 - len; k++) out.push(v);
    }
  }
  return new Uint8Array(out);
}

interface PsImage {
  filter: string;
  colorSpace: string;
  width: number;
  height: number;
  decode: string;
  data: Uint8Array;
}

function psImages(eps: string): PsImage[] {
  const re =
    /\/scImData scImRaw (.*?) filter def\n\/(Device\w+) setcolorspace\n\{ << \/ImageType 1 \/Width (\d+) \/Height (\d+) \/BitsPerComponent 8 \/Decode \[([\d ]+)\] .*?>> image scImData closefile scImRaw flushfile \} exec\n([\s\S]*?~>)/g;
  return [...eps.matchAll(re)].map((m) => ({
    filter: m[1],
    colorSpace: m[2],
    width: Number(m[3]),
    height: Number(m[4]),
    decode: m[5],
    data: ascii85Decode(m[6]),
  }));
}

function balanced(src: string, open: string, close: string): boolean {
  let depth = 0;
  for (const tok of src.split(/\s+/)) {
    if (tok === open) depth++;
    else if (tok === close && --depth < 0) return false;
  }
  return depth === 0;
}

// ---------------------------------------------------------------- image scenes

describe('scene image nodes → PDF / EPS / raster', () => {
  const png = alphaPng();
  const pngNode: SceneImageNode = {
    kind: 'image',
    id: 'png',
    x: 10,
    y: 10,
    width: 20,
    height: 10,
    href: png.uri,
    mimeType: 'image/png',
    pixelWidth: 4,
    pixelHeight: 2,
  };
  const jpegNode: SceneImageNode = {
    kind: 'image',
    id: 'jpeg',
    x: 40,
    y: 10,
    width: 16,
    height: 16,
    href: jpegUri(JPEG_RGB_B64),
    mimeType: 'image/jpeg',
    pixelWidth: 16,
    pixelHeight: 16,
  };
  // Same JPEG again, cropped, translucent and clipped (inside a translated group).
  const jpegCopy: SceneImageNode = {
    ...jpegNode,
    id: 'jpeg-copy',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    sourceRect: { x: 8, y: 0, width: 8, height: 8 },
    opacity: 0.5,
    clipId: 'half',
  };
  const doc = sceneOf(
    [pngNode, jpegNode, { kind: 'group', translateX: 60, translateY: 30, children: [jpegCopy] }],
    { clips: [{ id: 'half', x: 0, y: 0, width: 5, height: 10 }] },
  );

  it('writes image XObjects with a correct xref table', () => {
    const bytes = exportSceneToPdf(doc);
    const objs = parsePdf(bytes);
    const text = latin1(bytes);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    const images = imageObjects(objs);
    // JPEG (shared by both nodes) + PNG colour + PNG soft mask
    expect(images).toHaveLength(3);
    const jpeg = images.find((o) => /\/DCTDecode/.test(o.dict))!;
    expect(jpeg.dict).toContain('/Width 16 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8');
    expect(Buffer.from(jpeg.stream!).equals(JPEG_BYTES)).toBe(true); // passed through unchanged
    const rgb = images.find((o) => /\/SMask \d+ 0 R/.test(o.dict))!;
    expect(rgb.dict).toContain('/Width 4 /Height 2 /ColorSpace /DeviceRGB');
    expect(rgb.dict).toContain('/FlateDecode');
    const pixels = unzlibSync(rgb.stream!);
    expect(Array.from(pixels.subarray(0, 3))).toEqual([255, 0, 0]);
    expect(Array.from(pixels.subarray(6, 9))).toEqual([0, 0, 255]);
    const smaskId = Number(/\/SMask (\d+) 0 R/.exec(rgb.dict)![1]);
    const smask = objs.get(smaskId)!;
    expect(smask.dict).toContain('/ColorSpace /DeviceGray');
    expect(Array.from(unzlibSync(smask.stream!))).toEqual([255, 255, 128, 128, 255, 255, 128, 128]);
  });

  it('places, crops, clips and fades pictures in the content stream', () => {
    const objs = parsePdf(exportSceneToPdf(doc));
    const content = pageContent(objs);
    const page = [...objs.values()].find((o) => /\/Type \/Page\b/.test(o.dict))!;
    expect(page.dict).toMatch(/\/XObject << \/Im1 \d+ 0 R \/Im2 \d+ 0 R >>/);
    expect(content.match(/\/Im\d Do/g)).toHaveLength(3);
    // PNG: 20 × 10 mm at (10, 10) on a 60 mm page → 56.693 × 28.346 pt at (28.346, 113.386)
    expect(content).toContain('56.693 0 0 28.346 28.346 113.386 cm\n/Im1 Do');
    // Cropped copy: right half of the JPEG (sourceRect 8 px wide) over 10 mm → full image is 20 mm wide
    const cropBlock = content.slice(content.lastIndexOf('q\n'));
    expect(cropBlock).toMatch(/^q\n170\.079 56\.693 14\.173 28\.346 re W n\n170\.079 56\.693 28\.346 28\.346 re W n\n\/GS\d+ gs\n56\.693 0 0 56\.693 141\.732 28\.346 cm\n\/Im2 Do\nQ/);
    expect(balanced(content, 'q', 'Q')).toBe(true);
    const gs = [...objs.values()].find((o) => /\/Type \/ExtGState \/ca 0\.50/.test(o.dict));
    expect(gs).toBeDefined();
  });

  it('re-imports through the independent PDF importer (JPEG bytes intact, PNG with alpha, placement)', () => {
    const { drawing } = importPdfAsVectorDrawing(exportSceneToPdf(doc));
    const images: Array<{ href: string; mimeType: string; pixelWidth: number; pixelHeight: number }> = [];
    const walk = (items: readonly { type: string }[]): void => {
      for (const it of items as any[]) {
        if (it.type === 'image') images.push(it);
        if (it.type === 'group') walk(it.items);
      }
    };
    walk(drawing.items);
    expect(images).toHaveLength(3);
    const jpegs = images.filter((i) => i.mimeType === 'image/jpeg');
    expect(jpegs).toHaveLength(2);
    expect(Buffer.from(parseDataUri(jpegs[0].href)!.bytes).equals(JPEG_BYTES)).toBe(true);
    const pngImg = images.find((i) => i.mimeType === 'image/png')!;
    expect([pngImg.pixelWidth, pngImg.pixelHeight]).toEqual([4, 2]);
    const decoded = decodePng(parseDataUri(pngImg.href)!.bytes);
    expect(Array.from(decoded.rgba)).toEqual(Array.from(png.rgba));
  });

  it('keeps documents without pictures free of image resources', () => {
    const plain = sceneOf([{ kind: 'rect', x: 1, y: 1, width: 5, height: 5, fill: '#ff0000' }]);
    const text = latin1(exportSceneToPdf(plain));
    parsePdf(exportSceneToPdf(plain));
    expect(text).not.toContain('/XObject');
    expect(text).toMatch(/\/Resources << \/Font << \/F1 4 0 R \/F2 5 0 R \/F3 6 0 R >> >>/);
  });

  it('passes grey and Adobe CMYK JPEGs through with the right colour space and decode array', () => {
    const nodes: SceneImageNode[] = [JPEG_GRAY_B64, JPEG_CMYK_B64].map((b64, i) => ({
      kind: 'image',
      x: 5 + i * 20,
      y: 5,
      width: 10,
      height: 10,
      href: jpegUri(b64),
      mimeType: 'image/jpeg',
      pixelWidth: 8,
      pixelHeight: 8,
    }));
    const images = imageObjects(parsePdf(exportSceneToPdf(sceneOf(nodes))));
    expect(images).toHaveLength(2);
    expect(images[0].dict).toContain('/ColorSpace /DeviceGray');
    expect(images[1].dict).toContain('/ColorSpace /DeviceCMYK');
    expect(images[1].dict).toContain('/Decode [1 0 1 0 1 0 1 0]');
    expect(readJpegPassThroughInfo(Buffer.from(JPEG_CMYK_B64, 'base64'))).toMatchObject({ components: 4, adobe: true });
    expect(readJpegPassThroughInfo(Buffer.from(JPEG_PROGRESSIVE_B64, 'base64'))).toMatchObject({ components: 3, progressive: true });
  });

  it('skips unreadable pictures instead of writing a broken reference', () => {
    const bad: SceneImageNode = { ...pngNode, href: 'data:image/png;base64,AAAA' };
    const objs = parsePdf(exportSceneToPdf(sceneOf([bad])));
    expect(pageContent(objs)).not.toContain(' Do');
    expect(imageObjects(objs)).toHaveLength(0);
  });

  it('writes Level 2 EPS images: DCT pass-through and run-length RGB composited over white', () => {
    const eps = exportSceneToEps(doc);
    expect(eps).toContain('%%LanguageLevel: 2');
    expect(eps).toMatch(/>> image scImData closefile scImRaw flushfile \} exec/);
    expect(balanced(eps, 'gsave', 'grestore')).toBe(true);
    for (const line of eps.split('\n')) expect(line.length).toBeLessThanOrEqual(255);
    const imgs = psImages(eps);
    expect(imgs).toHaveLength(3);
    // PNG → RGB samples, alpha 128 blended over white
    const pngImg = imgs[0];
    expect(pngImg).toMatchObject({ filter: '/RunLengthDecode', colorSpace: 'DeviceRGB', width: 4, height: 2 });
    const rgb = runLengthDecode(pngImg.data);
    expect(rgb).toHaveLength(4 * 2 * 3);
    expect(Array.from(rgb.subarray(0, 3))).toEqual([255, 0, 0]);
    expect(Array.from(rgb.subarray(6, 9))).toEqual([127, 127, 255]);
    // opaque JPEG passes through unchanged
    expect(imgs[1]).toMatchObject({ filter: '/DCTDecode', colorSpace: 'DeviceRGB', width: 16, height: 16, decode: '0 1 0 1 0 1' });
    expect(Buffer.from(imgs[1].data).equals(JPEG_BYTES)).toBe(true);
    // the 50 % JPEG copy is decoded and faded towards white
    expect(imgs[2].filter).toBe('/RunLengthDecode');
    const faded = runLengthDecode(imgs[2].data);
    expect(faded[0]).toBeGreaterThan(130);
    expect(faded[0]).toBeLessThan(150);
    // crop + document clip around the copy
    expect(eps).toMatch(/170\.079 56\.693 14\.173 28\.346 scRect clip newpath\n170\.079 56\.693 28\.346 28\.346 scRect clip newpath\n141\.732 28\.346 translate 56\.693 56\.693 scale/);
  });

  it('round-trips noisy translucent pictures through RunLength + ASCII85 (EPS) and Flate + SMask (PDF)', () => {
    const w = 37;
    const h = 23;
    const rgba = new Uint8Array(w * h * 4);
    let seed = 7;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 256;
    for (let i = 0; i < w * h; i++) {
      const x = i % w;
      // black runs (ASCII85 'z' groups, RunLength repeats), noise, translucent noise
      rgba.set(x < 10 ? [0, 0, 0, 255] : [rnd(), rnd(), rnd(), x > 30 ? rnd() : 255], i * 4);
    }
    const href = `data:image/png;base64,${Buffer.from(encodeRgbaToPng(w, h, rgba, 72)).toString('base64')}`;
    const node: SceneImageNode = { kind: 'image', x: 5, y: 5, width: 37, height: 23, href, mimeType: 'image/png', pixelWidth: w, pixelHeight: h };
    const eps = exportSceneToEps(sceneOf([node]));
    const [ps] = psImages(eps);
    const samples = runLengthDecode(ps.data);
    expect(samples).toHaveLength(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      const a = rgba[i * 4 + 3] / 255;
      for (let c = 0; c < 3; c++) {
        const want = a >= 0.999 ? rgba[i * 4 + c] : Math.round(rgba[i * 4 + c] * a + 255 * (1 - a));
        expect(samples[i * 3 + c]).toBe(want);
      }
    }
    const objs = parsePdf(exportSceneToPdf(sceneOf([node])));
    const [pic] = pictureObjects(objs);
    const colour = unzlibSync(pic.stream!);
    const alpha = unzlibSync(objs.get(Number(/\/SMask (\d+) 0 R/.exec(pic.dict)![1]))!.stream!);
    for (let i = 0; i < w * h; i++) {
      expect([colour[i * 3], colour[i * 3 + 1], colour[i * 3 + 2], alpha[i]]).toEqual(Array.from(rgba.subarray(i * 4, i * 4 + 4)));
    }
  });

  it('decodes progressive JPEGs for EPS (DCTDecode needs Level 3 for those)', () => {
    const node: SceneImageNode = { ...jpegNode, href: jpegUri(JPEG_PROGRESSIVE_B64) };
    const imgs = psImages(exportSceneToEps(sceneOf([node])));
    expect(imgs).toHaveLength(1);
    expect(imgs[0].filter).toBe('/RunLengthDecode');
    const rgb = runLengthDecode(imgs[0].data);
    expect(Math.abs(rgb[0] - 30)).toBeLessThan(8);
    expect(Math.abs(rgb[1] - 160)).toBeLessThan(8);
  });

  it('rasterizes pictures with their colours, alpha, crop, clip and opacity', () => {
    const img = rasterizeScene(doc, { dpi: 254, supersample: 1 }); // 10 px / mm
    const px = (xMm: number, yMm: number): number[] => {
      const i = (Math.floor(yMm * 10) * img.width + Math.floor(xMm * 10)) * 4;
      return [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
    };
    const near = (got: number[], want: number[], tol = 6): boolean => got.every((v, i) => Math.abs(v - want[i]) <= tol);
    expect(px(12, 12)).toEqual([255, 0, 0]); // opaque red half
    expect(near(px(27, 17), [127, 127, 255])).toBe(true); // 50 % blue half over white
    const expectedJpeg = Array.from(decodeJpeg(JPEG_BYTES).rgba.subarray(0, 3));
    expect(near(px(48, 18), expectedJpeg, 3)).toBe(true);
    expect(near(expectedJpeg, [30, 160, 90], 6)).toBe(true);
    // translucent copy at (60..70, 30..40), clipped to its left half
    const faded = px(62, 35);
    expect(near(faded, [142, 207, 172], 8)).toBe(true);
    expect(px(67, 35)).toEqual([255, 255, 255]);
    expect(px(5, 5)).toEqual([255, 255, 255]);
    // PNG export decodes back to the same pixels
    const pngOut = decodePng(exportSceneToPng(doc, { dpi: 254, supersample: 1 }));
    const o = (120 * pngOut.width + 120) * 4;
    expect(Array.from(pngOut.rgba.subarray(o, o + 3))).toEqual([255, 0, 0]);
  });

  it('maps sourceRect onto the node rectangle in every writer', () => {
    // Show only the right (magenta) pixel of a green | magenta image.
    const node: SceneImageNode = {
      kind: 'image',
      x: 10,
      y: 10,
      width: 20,
      height: 20,
      href: twoColourPng(),
      mimeType: 'image/png',
      pixelWidth: 2,
      pixelHeight: 1,
      sourceRect: { x: 1, y: 0, width: 1, height: 1 },
    };
    const d = sceneOf([node]);
    const img = rasterizeScene(d, { dpi: 254, supersample: 1 });
    for (const [x, y] of [
      [11, 11],
      [20, 20],
      [29, 29],
    ]) {
      const i = (y * 10 * img.width + x * 10) * 4;
      expect([img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]]).toEqual([200, 0, 200]);
    }
    const i0 = (20 * 10 * img.width + 9 * 10) * 4;
    expect([img.rgba[i0], img.rgba[i0 + 1], img.rgba[i0 + 2]]).toEqual([255, 255, 255]);
    const content = pageContent(parsePdf(exportSceneToPdf(d)));
    // full image: 40 mm wide starting 20 mm left of the node
    expect(content).toContain('28.346 85.039 56.693 56.693 re W n\n113.386 0 0 56.693 -28.346 85.039 cm');
    expect(renderSceneToSvg(d)).toContain('clip-path');
  });
});

// ---------------------------------------------------------------- diagram round trips

const INKSCAPE_SVG = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with Inkscape (http://www.inkscape.org/) -->
<svg width="80mm" height="60mm" viewBox="0 0 80 60" version="1.1" id="svg5"
   inkscape:version="1.3.2 (091e20e, 2023-11-25)" sodipodi:docname="cell.svg"
   xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
   xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
   xmlns:xlink="http://www.w3.org/1999/xlink" xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg">
  <sodipodi:namedview id="namedview7" pagecolor="#ffffff" inkscape:document-units="mm" inkscape:zoom="2.1" />
  <defs id="defs2">
    <linearGradient inkscape:collect="always" id="linearGradient1">
      <stop style="stop-color:#1f77b4;stop-opacity:1" offset="0" id="stop1" />
      <stop style="stop-color:#1f77b4;stop-opacity:0" offset="1" id="stop2" />
    </linearGradient>
    <linearGradient inkscape:collect="always" xlink:href="#linearGradient1" id="linearGradient3"
       x1="10" y1="30" x2="70" y2="30" gradientUnits="userSpaceOnUse" />
    <radialGradient id="radial1" cx="40" cy="30" r="12" gradientUnits="userSpaceOnUse">
      <stop offset="0" style="stop-color:#ffffff" />
      <stop offset="1" style="stop-color:#d62728" />
    </radialGradient>
  </defs>
  <g inkscape:label="Layer 1" inkscape:groupmode="layer" id="layer1" transform="translate(5,2)">
    <ellipse style="fill:url(#linearGradient3);stroke:#000000;stroke-width:0.5" id="cell" cx="40" cy="30" rx="30" ry="20" />
    <circle style="fill:url(#radial1)" id="nucleus" cx="40" cy="30" r="10" />
    <g transform="rotate(15,20,20) scale(1.1)">
      <path d="m 10,10 a 4,4 0 0 1 8,0 v 6 h -8 z" style="fill:#2ca02c;stroke:none" id="receptor" />
    </g>
    <path d="M10 50 C 20 40, 30 60, 40 50 S 60 40, 70 50" style="fill:none;stroke:#9467bd;stroke-width:1" id="wave" />
    <text xml:space="preserve" style="font-size:6pt;font-family:Arial;fill:#000000" x="10" y="57" id="label"><tspan sodipodi:role="line" x="10" y="57">Cell <tspan style="font-weight:bold">membrane</tspan></tspan></text>
  </g>
</svg>`;

const ILLUSTRATOR_SVG = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 27.5.0, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg version="1.1" id="Layer_1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 width="240px" height="160px" viewBox="0 0 240 160" style="enable-background:new 0 0 240 160;" xml:space="preserve">
<style type="text/css">
	.st0{fill:#FFFFFF;stroke:#231F20;stroke-miterlimit:10;}
	.st1{fill:#2E3192;}
	.st2{font-family:'TimesNewRomanPSMT';}
	.st3{font-size:12px;}
	.st4{fill:none;stroke:#ED1C24;stroke-width:2;stroke-linecap:round;}
</style>
<rect x="10" y="10" class="st0" width="100" height="60"/>
<circle class="st1" cx="160" cy="40" r="25"/>
<path class="st4" d="M10,100c20-20,40,20,60,0s40-20,60,0"/>
<polygon class="st1" points="150,90 200,90 175,130"/>
<text transform="matrix(1 0 0 1 20 140)" class="st1 st2 st3">Dose (µM)</text>
</svg>`;

function bioRenderSvg(pngUri: string): string {
  return `<svg width="600" height="400" viewBox="0 0 600 400" fill="none" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
<g id="biorender-figure-root">
  <g id="icon-cell" transform="translate(40 30)">
    <g clip-path="url(#clip0_1_2)">
      <g transform="translate(5 5) scale(1.5)">
        <g opacity="0.9">
          <path id="membrane" d="M10 10C20 0 30 0 40 10L40 40H10Z" fill="#E76F51" stroke="#264653" stroke-width="1.5"/>
          <image id="micrograph" x="12" y="12" width="32" height="24" xlink:href="${pngUri}"/>
        </g>
      </g>
    </g>
  </g>
  <g id="arrow" transform="translate(200 100)">
    <path d="M0 0L100 0" stroke="#264653" stroke-width="3"/>
    <path d="M100 -8L116 0L100 8Z" fill="#264653"/>
  </g>
</g>
<defs>
  <clipPath id="clip0_1_2"><rect width="120" height="90" fill="white"/></clipPath>
</defs>
</svg>`;
}

const CANVAS_X_SVG = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Generator: Canvas X Draw 7, SVG Export Filter -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="4in" height="3in" viewBox="0 0 288 216">
 <path id="arc1" d="M 20 100 A 50 50 0 0 1 120 100" fill="none" stroke="#1f77b4" stroke-width="2"/>
 <path id="pie" d="M 200 100 L 250 100 A 50 50 0 0 0 200 50 Z" fill="#ff7f0e"/>
 <path id="ell" d="M 40 160 a 30 15 30 1 0 60 0 a 30 15 30 1 0 -60 0 z" fill="#2ca02c" fill-opacity="0.6" stroke="black"/>
 <polygon id="tri" points="150,150 200,150 175,190" fill="rgb(50%,20%,10%)"/>
</svg>`;

interface Program {
  name: string;
  svg: string;
  embeddedImages: number;
}

function programs(): Program[] {
  // BioRender embeds real pictures; this one is a decodable 4×2 PNG.
  return [
    { name: 'Inkscape', svg: INKSCAPE_SVG, embeddedImages: 0 },
    { name: 'Adobe Illustrator', svg: ILLUSTRATOR_SVG, embeddedImages: 0 },
    { name: 'BioRender', svg: bioRenderSvg(alphaPng().uri), embeddedImages: 1 },
    { name: 'Canvas X', svg: CANVAS_X_SVG, embeddedImages: 0 },
  ];
}

describe('per-program diagram round trip: SVG → vector node → SVG / PDF / EPS', () => {
  for (const prog of programs()) {
    describe(prog.name, () => {
      const parsed = parseSvgDiagram(prog.svg);
      const { drawing } = parsed;
      const vb = drawing.viewBox;
      const node: SceneVectorNode = {
        kind: 'vector',
        id: 'diagram',
        x: 5,
        y: 5,
        width: 90,
        height: (90 * vb.height) / vb.width,
        drawing,
      };
      const doc: SceneDocument = {
        widthMm: 100,
        heightMm: 10 + node.height,
        backgroundColor: '#ffffff',
        layers: [{ id: 'annotations', nodes: [node] }],
      };

      it('imports as pure vectors', () => {
        expect(parsed.pendingRasters).toHaveLength(0);
        expect(drawing.rasterizedElements ?? []).toHaveLength(0);
        expect(drawing.items.length).toBeGreaterThan(0);
      });

      it('exports SVG paths', () => {
        const svg = renderSceneToSvg(doc);
        expect(svg).toContain('<path');
        expect((svg.match(/<image\b/g) ?? []).length).toBe(prog.embeddedImages);
      });

      it('exports PDF vector path operators with a valid xref', () => {
        const objs = parsePdf(exportSceneToPdf(doc));
        const content = pageContent(objs);
        expect(content).toMatch(/[\d.] m\b/);
        expect(content).toMatch(/[\d.] [cl]\b/);
        expect(content).toMatch(/(^|\s)(f\*?|S|B\*?)\n/m);
        expect(balanced(content, 'q', 'Q')).toBe(true);
        // nothing rasterised: only the embedded pictures become image XObjects
        expect(pictureObjects(objs)).toHaveLength(prog.embeddedImages);
        expect((content.match(/ Do\b/g) ?? []).length).toBe(prog.embeddedImages);
      });

      it('exports EPS vector path operators', () => {
        const eps = exportSceneToEps(doc);
        expect(eps).toContain('moveto');
        expect(eps).toMatch(/curveto|lineto/);
        expect(eps).toMatch(/\b(fill|eofill|stroke)\b/);
        expect(balanced(eps, 'gsave', 'grestore')).toBe(true);
        expect(psImages(eps)).toHaveLength(prog.embeddedImages);
      });
    });
  }

  it('Inkscape: gradients become shadings, stop opacity a luminosity soft mask, LanguageLevel 3 in EPS', () => {
    const { drawing } = parseSvgDiagram(INKSCAPE_SVG);
    const doc = sceneOf([{ kind: 'vector', x: 10, y: 0, width: 80, height: 60, drawing }]);
    const objs = parsePdf(exportSceneToPdf(doc));
    const all = [...objs.values()].map((o) => o.dict).join('\n');
    expect(all).toMatch(/\/ShadingType 2/);
    expect(all).toMatch(/\/ShadingType 3/);
    expect(all).toMatch(/\/SMask << \/Type \/Mask \/S \/Luminosity \/G \d+ 0 R >>/);
    expect(all).toMatch(/\/Group << \/S \/Transparency \/CS \/DeviceGray >>/);
    const content = pageContent(objs);
    expect(content).toMatch(/\/Sh\d+ sh/);
    expect(content).toMatch(/\/SM1 gs/);
    // bold tspan → Helvetica-Bold (F2), regular → F1
    expect(content).toMatch(/BT \/F1 [\d.]+ Tf .*\(Cell \) Tj ET/);
    expect(content).toMatch(/BT \/F2 [\d.]+ Tf .*\(membrane\) Tj ET/);
    const eps = exportSceneToEps(doc);
    expect(eps).toContain('%%LanguageLevel: 3');
    expect(eps).not.toContain('%%LanguageLevel: 2');
    expect(eps).toContain('shfill');
  });

  it('Illustrator: Times text gets an extra standard font resource and Latin-1 text', () => {
    const { drawing } = parseSvgDiagram(ILLUSTRATOR_SVG);
    const doc = sceneOf([{ kind: 'vector', x: 10, y: 0, width: 80, height: 53, drawing }]);
    const objs = parsePdf(exportSceneToPdf(doc));
    const page = [...objs.values()].find((o) => /\/Type \/Page\b/.test(o.dict))!;
    const f4 = /\/F4 (\d+) 0 R/.exec(page.dict);
    expect(f4).not.toBeNull();
    expect(objs.get(Number(f4![1]))!.dict).toMatch(/\/BaseFont \/Times-Roman \/Encoding <<.*\/BaseEncoding \/WinAnsiEncoding/);
    expect(pageContent(objs)).toMatch(/BT \/F4 [\d.]+ Tf .*\(Dose \\\(\\265M\\\)\) Tj ET/);
    // WinAnsi typographic characters survive in diagram text
    const quoted = parseSvgDiagram('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 20"><text x="1" y="15" font-size="10">“Café” • 5 €</text></svg>');
    const q = pageContent(parsePdf(exportSceneToPdf(sceneOf([{ kind: 'vector', x: 0, y: 0, width: 100, height: 20, drawing: quoted.drawing }]))));
    expect(q).toContain('(\\223Caf\\351\\224 \\225 5 \\200) Tj');
  });

  it('BioRender: the embedded picture is written once at full resolution inside the clip', () => {
    const png = alphaPng();
    const { drawing } = parseSvgDiagram(bioRenderSvg(png.uri));
    const node: SceneVectorNode = { kind: 'vector', x: 0, y: 0, width: 60, height: 40, drawing, clipId: 'c' };
    const doc = sceneOf([node], { clips: [{ id: 'c', x: 0, y: 0, width: 30, height: 40 }] });
    const objs = parsePdf(exportSceneToPdf(doc));
    const images = imageObjects(objs);
    expect(images.filter((o) => /\/SMask/.test(o.dict))).toHaveLength(1);
    expect(images.some((o) => o.dict.includes('/Width 4 /Height 2'))).toBe(true);
    const content = pageContent(objs);
    // node clipId → outer document clip, then the writer's own node rectangle clip
    expect(content).toMatch(/^1\.000 1\.000 1\.000 rg 0 0 283\.465 170\.079 re f\nq 0 56\.693 85\.039 113\.386 re W n\nq\n0 56\.69\d* 170\.07\d* 113\.38\d* re W n\n/);
    const eps = exportSceneToEps(doc);
    expect(eps).toMatch(/gsave 0 56\.693 85\.039 113\.386 scRect clip newpath\ngsave/);
  });

  it('rasterizes diagrams through the flattener, honouring the node clip', () => {
    const { drawing } = parseSvgDiagram(CANVAS_X_SVG);
    // 288 × 216 user units → 96 × 72 mm (3 units per mm)
    const node: SceneVectorNode = { kind: 'vector', x: 0, y: 0, width: 96, height: 72, drawing, clipId: 'left' };
    const doc: SceneDocument = {
      widthMm: 100,
      heightMm: 80,
      backgroundColor: '#ffffff',
      clips: [{ id: 'left', x: 0, y: 0, width: 70, height: 80 }],
      layers: [{ id: 'annotations', nodes: [{ kind: 'group', translateX: 2, translateY: 3, children: [node] }] }],
    };
    const img = rasterizeScene(doc, { dpi: 254, supersample: 1 });
    const px = (xMm: number, yMm: number): number[] => {
      const i = (Math.round(yMm * 10) * img.width + Math.round(xMm * 10)) * 4;
      return [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
    };
    // triangle (150..200 × 150..190 units) centre ≈ (175, 165) → mm (58.3 + 2, 55 + 3)
    expect(px(60.3, 58)).toEqual([128, 51, 26]);
    // the pie slice (x 200..250 units → 66.7..83.3 mm, +2) is clipped at x = 70 mm (+2)
    expect(px(70, 30)).toEqual([255, 127, 14]);
    expect(px(76, 30)).toEqual([255, 255, 255]);
    // the clip ids registered for the render do not leak into the document
    expect(doc.clips).toHaveLength(1);
  });
});

describe('picture labels and marks in every export format', () => {
  it('exports lane labels, size markers, arrows and boxes on a blot to PDF, EPS and PNG', async () => {
    const { buildImagePanelScene, DEFAULT_TYPOGRAPHY } = await import('@sigcurve/stat-core');
    const uri = twoColourPng();
    const ws = {
      assets: [{ id: 'a1', name: 'blot.png', mimeType: 'image/png', widthPx: 2, heightPx: 1, data: uri.split(',')[1] }],
    };
    const doc = buildImagePanelScene(
      ws,
      'p',
      {
        kind: 'image',
        assetId: 'a1',
        annotations: [
          {
            kind: 'lanes',
            id: 'ln',
            laneCount: 2,
            firstU: 0.25,
            lastU: 0.75,
            rows: [
              { labels: ['WT', 'KO'], angleDeg: 45 },
              { labels: ['-', '+'], title: 'EGF' },
            ],
          },
          { kind: 'markers', id: 'mk', side: 'left', unit: 'kDa', marks: [{ v: 0.5, label: '70' }] },
          { kind: 'arrow', id: 'ar', u: 0.5, v: 0.5, angleDeg: 180, label: 'p-ERK' },
          { kind: 'box', id: 'bx', u0: 0.1, v0: 0.1, u1: 0.4, v1: 0.6, dashed: true },
        ],
      },
      60,
      30,
      DEFAULT_TYPOGRAPHY,
    );
    // The drawing commands are compressed in the file: read them inflated.
    const pdf = pdfPlainText(exportSceneToPdf(doc));
    expect(pdf).toContain('kDa');
    expect(pdf).toContain('EGF');
    const eps = exportSceneToEps(doc);
    expect(eps).toContain('(kDa)');
    expect(eps).toContain('(p-ERK)');
    const png = decodePng(exportSceneToPng(doc, { dpi: 150 }));
    expect(png.width).toBeGreaterThan(300);
  });
});
