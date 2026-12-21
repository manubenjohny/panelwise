import { describe, expect, it } from 'vitest';
import { unzlibSync, zlibSync } from 'fflate';
import {
  MM_TO_PT,
  type SceneDocument,
  type VectorDrawing,
  type VectorGroupItem,
  type VectorImageItem,
  type VectorItem,
  type VectorPathItem,
  type VectorTextItem,
} from '@sigcurve/stat-core';
import { exportSceneToPdf } from '../src/export/pdf.js';
import {
  VectorImportError,
  extractEpsPreviewTiff,
  importEpsAsVectorDrawing,
  importPdfAsVectorDrawing,
} from '../src/import/pdf-vector.js';

// ---------------------------------------------------------------------------------------------
// A tiny PDF writer for the tests
// ---------------------------------------------------------------------------------------------

type Obj = string | { dict: string; data: Uint8Array | string; compress?: boolean };

function bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

class Writer {
  chunks: Uint8Array[] = [];
  pos = 0;
  constructor(start = 0) {
    this.pos = start;
  }
  push(s: string | Uint8Array): void {
    const b = typeof s === 'string' ? bytes(s) : s;
    this.chunks.push(b);
    this.pos += b.length;
  }
  bytes(): Uint8Array {
    return concat(this.chunks);
  }
}

function writeObj(w: Writer, num: number, o: Obj): void {
  if (typeof o === 'string') {
    w.push(`${num} 0 obj\n${o}\nendobj\n`);
    return;
  }
  let data = typeof o.data === 'string' ? bytes(o.data) : o.data;
  let dict = o.dict;
  if (o.compress) {
    data = zlibSync(data);
    dict += ' /Filter /FlateDecode';
  }
  w.push(`${num} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`);
  w.push(data);
  w.push('\nendstream\nendobj\n');
}

/** Classic xref table. Object i (0-based) gets number i + 1; object 1 must be the catalog. */
function pdfClassic(objs: Obj[], trailerExtra = ''): Uint8Array {
  const w = new Writer();
  w.push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(w.pos);
    writeObj(w, i + 1, o);
  });
  const xref = w.pos;
  let x = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) x += `${String(off).padStart(10, '0')} 00000 n \n`;
  w.push(`${x}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R ${trailerExtra} >>\nstartxref\n${xref}\n%%EOF\n`);
  return w.bytes();
}

/** PDF 1.5: non-stream objects in a compressed object stream, a PNG-predicted xref stream. */
function pdfCompressed(objs: Obj[]): Uint8Array {
  const n = objs.length;
  const objStmNum = n + 1;
  const xrefNum = n + 2;
  const w = new Writer();
  w.push('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n');
  const inStm: number[] = [];
  const offsets = new Map<number, number>();
  objs.forEach((o, i) => {
    if (typeof o === 'string') inStm.push(i + 1);
    else {
      offsets.set(i + 1, w.pos);
      writeObj(w, i + 1, { ...o, compress: true });
    }
  });
  let body = '';
  const pairs: string[] = [];
  for (const num of inStm) {
    pairs.push(`${num} ${body.length}`);
    body += `${objs[num - 1] as string}\n`;
  }
  const head = `${pairs.join(' ')}\n`;
  offsets.set(objStmNum, w.pos);
  writeObj(w, objStmNum, {
    dict: `/Type /ObjStm /N ${inStm.length} /First ${head.length}`,
    data: head + body,
    compress: true,
  });
  offsets.set(xrefNum, w.pos);
  // Rows of [type(1) field2(4) field3(2)], PNG "Up" predictor.
  const rows: number[][] = [];
  for (let num = 0; num <= xrefNum; num++) {
    const row = new Array(7).fill(0);
    const idx = inStm.indexOf(num);
    if (num === 0) row[5] = 0xff;
    else if (idx >= 0) {
      row[0] = 2;
      row[4] = objStmNum;
      row[6] = idx;
    } else {
      const off = offsets.get(num)!;
      row[0] = 1;
      row[1] = (off >>> 24) & 255;
      row[2] = (off >>> 16) & 255;
      row[3] = (off >>> 8) & 255;
      row[4] = off & 255;
    }
    rows.push(row);
  }
  const predicted: number[] = [];
  let prev = new Array(7).fill(0);
  for (const row of rows) {
    predicted.push(2, ...row.map((v, i) => (v - prev[i] + 256) & 255));
    prev = row;
  }
  const data = zlibSync(Uint8Array.from(predicted));
  w.push(
    `${xrefNum} 0 obj\n<< /Type /XRef /Size ${xrefNum + 1} /W [1 4 2] /Root 1 0 R /Filter /FlateDecode ` +
      `/DecodeParms << /Predictor 12 /Columns 7 >> /Length ${data.length} >>\nstream\n`,
  );
  w.push(data);
  w.push(`\nendstream\nendobj\nstartxref\n${offsets.get(xrefNum)}\n%%EOF\n`);
  return w.bytes();
}

/** Catalog, pages, page (objects 1–3) + caller objects from 4. */
function singlePage(pageExtra: string, content: string | Uint8Array, more: Obj[] = [], mediaBox = '[0 0 200 100]'): Obj[] {
  return [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox ${mediaBox} /Contents 4 0 R ${pageExtra} >>`,
    { dict: '', data: content },
    ...more,
  ];
}

function flatten(items: readonly VectorItem[]): VectorItem[] {
  const out: VectorItem[] = [];
  for (const it of items) {
    out.push(it);
    if (it.type === 'group') out.push(...flatten(it.items));
  }
  return out;
}

function pointsOf(p: VectorPathItem): number[][] {
  return p.commands.map((c) => {
    switch (c.op) {
      case 'M':
      case 'L':
        return [c.x, c.y];
      case 'C':
        return [c.x1, c.y1, c.x2, c.y2, c.x, c.y];
      case 'Q':
        return [c.x1, c.y1, c.x, c.y];
      default:
        return [];
    }
  });
}

function expectPoints(actual: number[][], expected: number[][], tol = 1e-6): void {
  expect(actual.length).toBe(expected.length);
  actual.forEach((pt, i) => {
    expect(pt.length).toBe(expected[i].length);
    pt.forEach((v, k) => expect(Math.abs(v - expected[i][k])).toBeLessThanOrEqual(tol));
  });
}

/** RGBA pixels of a PNG written by `encodeRgbaToPng` (8-bit RGBA, filter 0). */
function decodePng(png: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let p = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  while (p < png.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    const data = png.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(p + 8);
      height = dv.getUint32(p + 12);
    } else if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const raw = unzlibSync(concat(idat));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) rgba.set(raw.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1)), y * width * 4);
  return { width, height, rgba };
}

function base64ToBytes(b64: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = b64.replace(/=+$/, '');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    buf = (buf << 6) | alphabet.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 255);
    }
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

const BASIC_CONTENT = [
  'q',
  '1 0 0 rg',
  '10 10 50 30 re f',
  '0 0 1 RG 2 w 1 J [4 2] 0 d',
  '10 50 m 30 90 70 90 90 50 c S',
  'Q',
  'q',
  '100 10 40 40 re W n',
  '0 1 0 0 k',
  '90 0 m 170 80 l 90 80 l h f',
  'Q',
  'q /GS1 gs 0 g',
  'BT /F1 12 Tf 20 20 Td (Neuron 1) Tj ET',
  'Q',
].join('\n');

const BASIC_RESOURCES = '/Resources << /Font << /F1 5 0 R >> /ExtGState << /GS1 << /Type /ExtGState /ca 0.5 /CA 0.5 >> >> >>';
const HELVETICA_BOLD = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

function checkBasicDrawing(drawing: VectorDrawing): void {
  expect(drawing.viewBox).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  expect(drawing.intrinsicWidthMm).toBeCloseTo((200 * 25.4) / 72, 6);
  expect(drawing.intrinsicHeightMm).toBeCloseTo((100 * 25.4) / 72, 6);
  const items = drawing.items;
  expect(items.map((i) => i.type)).toEqual(['path', 'path', 'group', 'text']);

  const rect = items[0] as VectorPathItem;
  expectPoints(pointsOf(rect), [[10, 90], [60, 90], [60, 60], [10, 60], []]);
  expect(rect.fill).toEqual({ type: 'solid', color: '#ff0000' });
  expect(rect.stroke).toBeNull();
  expect(rect.transform).toBeUndefined();

  const curve = items[1] as VectorPathItem;
  expectPoints(pointsOf(curve), [[10, 50], [30, 10, 70, 10, 90, 50]]);
  expect(curve.fill).toBeNull();
  expect(curve.stroke).toEqual({
    paint: { type: 'solid', color: '#0000ff' },
    width: 2,
    lineCap: 'round',
    miterLimit: 10,
    dash: [4, 2],
  });

  const group = items[2] as VectorGroupItem;
  expect(group.clip?.fillRule).toBeUndefined();
  expectPoints(
    group.clip!.commands.map((c) => (c.op === 'Z' ? [] : [(c as { x: number }).x, (c as { y: number }).y])),
    [[100, 90], [140, 90], [140, 50], [100, 50], []],
  );
  expect(group.items).toHaveLength(1);
  const magenta = group.items[0] as VectorPathItem;
  expect(magenta.fill).toEqual({ type: 'solid', color: '#ff00ff' });
  expectPoints(pointsOf(magenta), [[90, 100], [170, 20], [90, 20], []]);

  const text = items[3] as VectorTextItem;
  expect(text).toMatchObject({
    type: 'text',
    x: 20,
    y: 80,
    text: 'Neuron 1',
    fontSize: 12,
    fontFamily: 'Helvetica',
    fontWeight: 'bold',
    fill: { type: 'solid', color: '#000000' },
    fillOpacity: 0.5,
  });
  expect(text.transform).toBeUndefined();
  expect(text.fontStyle).toBeUndefined();
}

// A 1×1 baseline JPEG (bytes are passed through, never decoded).
const TINY_JPEG_B64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

describe('importPdfAsVectorDrawing — structure and basic painting', () => {
  it('imports paths, strokes, clip groups, CMYK colour, text and alpha from a classic-xref PDF', () => {
    const pdf = pdfClassic(singlePage(BASIC_RESOURCES, BASIC_CONTENT, [HELVETICA_BOLD]));
    const { drawing, pageCount } = importPdfAsVectorDrawing(pdf);
    expect(pageCount).toBe(1);
    checkBasicDrawing(drawing);
    expect(drawing.warnings).toEqual([]);
  });

  it('reads Flate-compressed content through object streams and a predicted xref stream', () => {
    const objs = singlePage(BASIC_RESOURCES, BASIC_CONTENT, [HELVETICA_BOLD]);
    const compressed = pdfCompressed(objs);
    expect(new TextDecoder('latin1').decode(compressed)).not.toContain('Neuron');
    const { drawing } = importPdfAsVectorDrawing(compressed);
    checkBasicDrawing(drawing);
    expect(drawing).toEqual(importPdfAsVectorDrawing(pdfClassic(objs)).drawing);
  });

  it('recovers objects when the xref offsets are wrong', () => {
    const good = pdfClassic(singlePage(BASIC_RESOURCES, BASIC_CONTENT, [HELVETICA_BOLD]));
    const text = new TextDecoder('latin1').decode(good).replace(/(\d{10}) 00000 n/g, (_m, off: string) =>
      `${String(Number(off) + 7).padStart(10, '0')} 00000 n`,
    );
    const { drawing } = importPdfAsVectorDrawing(bytes(text));
    checkBasicDrawing(drawing);
    expect(drawing.warnings.some((w) => /damaged/.test(w))).toBe(true);
  });

  it('follows /Prev chains of incremental updates (newest object wins)', () => {
    const base = pdfClassic(singlePage('', '0 0 1 rg 0 0 10 10 re f'));
    const firstXref = Number(/startxref\n(\d+)/.exec(new TextDecoder('latin1').decode(base))![1]);
    const w = new Writer(base.length);
    w.chunks.push(base);
    const off = w.pos;
    writeObj(w, 4, { dict: '', data: '0 1 0 rg 0 0 20 20 re f' });
    const xref = w.pos;
    w.push(`xref\n4 1\n${String(off).padStart(10, '0')} 00000 n \ntrailer\n<< /Size 5 /Root 1 0 R /Prev ${firstXref} >>\nstartxref\n${xref}\n%%EOF\n`);
    const { drawing } = importPdfAsVectorDrawing(w.bytes());
    const p = drawing.items[0] as VectorPathItem;
    expect(p.fill).toEqual({ type: 'solid', color: '#00ff00' });
    expectPoints(pointsOf(p), [[0, 100], [20, 100], [20, 80], [0, 80], []]);
  });

  it('merges consecutive groups with identical clips and drops clips that do not cut anything', () => {
    const content = [
      'q 10 10 100 50 re W n 1 0 0 rg 20 20 10 10 re f Q',
      'q 10 10 100 50 re W n 0 0 1 rg 40 20 10 10 re f Q',
      'q 10 10 100 50 re W n 0 1 0 rg 100 20 30 10 re f Q',
      'q 0 0 200 100 re W n 0 g 1 1 5 5 re f Q',
    ].join('\n');
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(singlePage('', content)));
    // First two clip groups contain their content entirely → clip dropped; the third cuts the
    // green rectangle → kept. The page-sized clip is a no-op.
    expect(drawing.items.map((i) => i.type)).toEqual(['path', 'path', 'group', 'path']);
    const g = drawing.items[2] as VectorGroupItem;
    expect((g.items[0] as VectorPathItem).fill).toEqual({ type: 'solid', color: '#00ff00' });
  });

  it('keeps identical clips merged into one group when content crosses the clip', () => {
    const content = [
      'q 10 10 50 50 re W n 1 0 0 rg 0 0 30 30 re f Q',
      'q 10 10 50 50 re W n 0 0 1 rg 40 40 30 30 re f Q',
    ].join('\n');
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(singlePage('', content)));
    expect(drawing.items).toHaveLength(1);
    const g = drawing.items[0] as VectorGroupItem;
    expect(g.type).toBe('group');
    expect(g.items).toHaveLength(2);
  });

  it('sets sourceApp from /Info and reports page count / page selection', () => {
    const objs: Obj[] = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 /MediaBox [0 0 300 150] >>',
      '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>',
      { dict: '', data: '1 0 0 rg 0 0 10 10 re f' },
      '<< /Type /Page /Parent 2 0 R /Contents 6 0 R /MediaBox [0 0 50 60] >>',
      { dict: '', data: '0 0 1 rg 0 0 10 10 re f' },
      '<< /Creator (Adobe Illustrator 27.0 \\(Windows\\)) /Producer (Adobe PDF library 16.07) >>',
    ];
    const pdf = pdfClassic(objs, '/Info 7 0 R');
    const first = importPdfAsVectorDrawing(pdf);
    expect(first.pageCount).toBe(2);
    expect(first.drawing.sourceApp).toBe('Adobe Illustrator 27.0');
    expect(first.drawing.viewBox).toEqual({ x: 0, y: 0, width: 300, height: 150 });
    const second = importPdfAsVectorDrawing(pdf, { page: 1 });
    expect(second.drawing.viewBox).toEqual({ x: 0, y: 0, width: 50, height: 60 });
    expect((second.drawing.items[0] as VectorPathItem).fill).toEqual({ type: 'solid', color: '#0000ff' });
    expect(() => importPdfAsVectorDrawing(pdf, { page: 2 })).toThrow(/Page 3 does not exist/);

    const anon = pdfClassic(
      [...objs.slice(0, 6), '<< /Creator (anonymous) /Producer (ReportLab PDF Library - www.reportlab.com) >>'],
      '/Info 7 0 R',
    );
    expect(importPdfAsVectorDrawing(anon).drawing.sourceApp).toBe('ReportLab PDF Library');
  });

  it('honours the CropBox (origin moves to its top-left corner)', () => {
    const pdf = pdfClassic(singlePage('/CropBox [50 20 150 80]', '0 g 60 30 10 10 re f'));
    const { drawing } = importPdfAsVectorDrawing(pdf);
    expect(drawing.viewBox).toEqual({ x: 0, y: 0, width: 100, height: 60 });
    expectPoints(pointsOf(drawing.items[0] as VectorPathItem), [[10, 50], [20, 50], [20, 40], [10, 40], []]);
  });
});

describe('importPdfAsVectorDrawing — shadings and gradients', () => {
  it('turns an axial shading pattern fill into a linear gradient in viewBox space', () => {
    const pattern =
      '<< /PatternType 2 /Matrix [1 0 0 1 50 0] /Shading << /ShadingType 2 /ColorSpace /DeviceRGB ' +
      '/Coords [0 0 100 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> ' +
      '/Extend [true true] >> >>';
    const pdf = pdfClassic(singlePage(`/Resources << /Pattern << /P1 ${pattern} >> >>`, '/Pattern cs /P1 scn 0 0 200 100 re f'));
    const { drawing } = importPdfAsVectorDrawing(pdf);
    const p = drawing.items[0] as VectorPathItem;
    expect(p.fill).toEqual({
      type: 'linear',
      x1: 50,
      y1: 100,
      x2: 150,
      y2: 100,
      stops: [
        { offset: 0, color: '#ff0000' },
        { offset: 1, color: '#0000ff' },
      ],
    });
  });

  it('bakes non-uniformly scaled linear gradients; keeps the transform for elliptical radial ones', () => {
    const fn = '/Function << /FunctionType 2 /Domain [0 1] /C0 [0] /C1 [1] /N 1 >>';
    const lin = `<< /PatternType 2 /Matrix [2 0 0 1 0 0] /Shading << /ShadingType 2 /ColorSpace /DeviceGray /Coords [0 0 10 10] ${fn} >> >>`;
    const rad = `<< /PatternType 2 /Matrix [2 0 0 1 0 0] /Shading << /ShadingType 3 /ColorSpace /DeviceGray /Coords [5 5 0 5 5 10] ${fn} >> >>`;
    const pdf = pdfClassic(
      singlePage(`/Resources << /Pattern << /P1 ${lin} /P2 ${rad} >> >>`, '/Pattern cs /P1 scn 0 0 50 50 re f /P2 scn 60 0 50 50 re f'),
    );
    const [p, q] = importPdfAsVectorDrawing(pdf).drawing.items as VectorPathItem[];
    // (10,10) in pattern space → (20, 90) in the viewBox must be at t = 1 of the baked gradient.
    expect(p.fill).toEqual({
      type: 'linear',
      x1: 0,
      y1: 100,
      x2: 8,
      y2: 84,
      stops: [
        { offset: 0, color: '#000000' },
        { offset: 1, color: '#ffffff' },
      ],
    });
    expect(q.fill).toMatchObject({ type: 'radial', cx: 5, cy: 5, r: 10, transform: [2, 0, 0, -1, 0, 100] });
  });

  it('merges `sh` inside a clip into one gradient-filled path (radial, stitched function)', () => {
    const shading =
      '<< /ShadingType 3 /ColorSpace /DeviceGray /Coords [50 50 0 50 50 30] /Extend [true true] ' +
      '/Function << /FunctionType 3 /Domain [0 1] /Bounds [0.4] /Encode [0 1 0 1] /Functions [' +
      '<< /FunctionType 2 /Domain [0 1] /C0 [0] /C1 [0.5] /N 1 >> << /FunctionType 2 /Domain [0 1] /C0 [0.5] /C1 [1] /N 1 >>] >> >>';
    const pdf = pdfClassic(singlePage(`/Resources << /Shading << /Sh1 ${shading} >> >>`, 'q 20 20 m 80 20 l 50 80 l h W n /Sh1 sh Q'));
    const { drawing } = importPdfAsVectorDrawing(pdf);
    expect(drawing.items).toHaveLength(1);
    const p = drawing.items[0] as VectorPathItem;
    expect(p.type).toBe('path');
    expectPoints(pointsOf(p), [[20, 80], [80, 80], [50, 20], []]);
    expect(p.fill).toEqual({
      type: 'radial',
      cx: 50,
      cy: 50,
      r: 30,
      stops: [
        { offset: 0, color: '#000000' },
        { offset: 0.4, color: '#808080' },
        { offset: 1, color: '#ffffff' },
      ],
    });
  });

  it('evaluates Separation tint transforms written as PostScript calculator functions', () => {
    const tint = '{ 0 exch dup 0.8 mul exch 0.6 mul 0 }';
    const content = '/CS0 cs 1 scn 0 0 10 10 re f /CS0 cs 0.5 scn 20 0 10 10 re f';
    const objs = singlePage('/Resources << /ColorSpace << /CS0 [/Separation /PANTONE#20Red /DeviceCMYK 5 0 R] >> >>', content, [
      { dict: '/FunctionType 4 /Domain [0 1] /Range [0 1 0 1 0 1 0 1]', data: tint },
    ]);
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect((drawing.items[0] as VectorPathItem).fill).toEqual({ type: 'solid', color: '#ff3366' });
    // tint 0.5 → CMYK (0, 0.4, 0.3, 0) → RGB (1, 0.6, 0.7)
    expect((drawing.items[1] as VectorPathItem).fill).toEqual({ type: 'solid', color: '#ff99b3' });
  });
});

describe('importPdfAsVectorDrawing — tiling patterns', () => {
  const tiling = (extra: string, data: string): Obj => ({
    dict: `/Type /Pattern /PatternType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 ${extra}`,
    data,
  });

  it('draws coloured tiling patterns (hatching) as vector tiles clipped to the shape', () => {
    const objs = singlePage('/Resources << /Pattern << /P1 5 0 R >> >>', '/Pattern cs /P1 scn 0 0 30 20 re f', [
      tiling('/PaintType 1 /Resources << >>', '1 0 0 RG 0 0 m 10 10 l S'),
    ]);
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.warnings).toEqual([]);
    const lines = flatten(drawing.items).filter((i): i is VectorPathItem => i.type === 'path');
    expect(lines).toHaveLength(6);
    expect(lines.every((l) => l.stroke?.paint.type === 'solid' && l.stroke.paint.color === '#ff0000' && !l.fill)).toBe(true);
    const starts = lines.map((l) => pointsOf(l)[0].join(',')).sort();
    expect(starts).toEqual(['0,100', '0,90', '10,100', '10,90', '20,100', '20,90']);
  });

  it('paints uncoloured tiling patterns in the colour given with scn', () => {
    const objs = singlePage(
      '/Resources << /ColorSpace << /Cs1 [/Pattern /DeviceRGB] >> /Pattern << /P2 5 0 R >> >>',
      '/Cs1 cs 0 0 1 /P2 scn 0 0 10 10 re f',
      [tiling('/PaintType 2', '1 0 0 rg 2 2 6 6 re f')],
    );
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.items).toHaveLength(1);
    const sq = drawing.items[0] as VectorPathItem;
    expect(sq.fill).toEqual({ type: 'solid', color: '#0000ff' });
    expectPoints(pointsOf(sq), [[2, 98], [8, 98], [8, 92], [2, 92], []]);
  });

  it('falls back to a flat colour when a pattern would need too many tiles', () => {
    const objs = singlePage('/Resources << /Pattern << /P1 5 0 R >> >>', '/Pattern cs /P1 scn 0 0 200 100 re f', [
      { dict: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 1 1] /XStep 1 /YStep 1', data: '0 0 1 rg 0 0 0.5 0.5 re f' },
    ]);
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.items).toHaveLength(1);
    expect((drawing.items[0] as VectorPathItem).fill).toEqual({ type: 'solid', color: '#0000ff' });
    expect(drawing.warnings.some((w) => /Tiling pattern/.test(w))).toBe(true);
  });

  it('unwraps single-tile patterns with a gradient soft mask (Chrome / Skia gradients with stop opacity)', () => {
    const grad = (c0: string, c1: string) =>
      `<< /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Extend [true true] ` +
      `/Function << /FunctionType 2 /Domain [0 1] /C0 [${c0}] /C1 [${c1}] /N 1 >> >> >>`;
    const objs = singlePage('/Resources << /Pattern << /P7 5 0 R >> >>', '/Pattern cs /P7 scn 10 10 50 30 re f', [
      {
        dict:
          '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 100 100] /XStep 102 /YStep 102 ' +
          `/Resources << /ExtGState << /G6 << /SMask << /Type /Mask /S /Luminosity /G 6 0 R >> >> >> /Pattern << /P3 ${grad('1 0 0', '0 0 1')} >> >>`,
        data: '/G6 gs /Pattern cs /P3 scn 0 0 100 100 re f*',
      },
      {
        dict: `/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Group << /S /Transparency /CS /DeviceRGB >> /Resources << /Pattern << /P4 ${grad('1 1 1', '0 0 0')} >> >>`,
        data: '/Pattern cs /P4 scn 0 0 100 100 re f*',
      },
    ]);
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.warnings).toEqual([]);
    expect(drawing.items).toHaveLength(1);
    const p = drawing.items[0] as VectorPathItem;
    expectPoints(pointsOf(p), [[10, 90], [60, 90], [60, 60], [10, 60], []]);
    expect(p.fill).toEqual({
      type: 'linear',
      x1: 0,
      y1: 100,
      x2: 100,
      y2: 100,
      stops: [
        { offset: 0, color: '#ff0000' },
        { offset: 1, color: '#0000ff', opacity: 0 },
      ],
    });
  });
});

describe('importPdfAsVectorDrawing — soft masks', () => {
  it('turns a solid luminosity mask into opacity + a clip to the mask shape', () => {
    const objs = singlePage(
      '/Resources << /ExtGState << /M1 << /SMask << /Type /Mask /S /Luminosity /G 5 0 R >> >> >> >>',
      'q /M1 gs 1 0 0 rg 0 0 100 100 re f Q 0 0 1 rg 150 0 10 10 re f',
      [{ dict: '/Type /XObject /Subtype /Form /BBox [0 0 200 100] /Group << /S /Transparency /CS /DeviceGray >>', data: '0.5 g 10 10 50 50 re f' }],
    );
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.warnings).toEqual([]);
    expect(drawing.items).toHaveLength(2);
    // Red page-size rectangle, clipped to the mask square and faded to 50 % → a 50 % red square.
    const red = drawing.items[0] as VectorPathItem;
    expectPoints(pointsOf(red), [[10, 90], [60, 90], [60, 40], [10, 40], []]);
    expect(red.fill).toEqual({ type: 'solid', color: '#ff0000' });
    expect(red.fillOpacity).toBe(0.5);
    // The mask ends with Q: the blue square is neither clipped nor faded.
    const blue = drawing.items[1] as VectorPathItem;
    expect(blue.fillOpacity).toBeUndefined();
  });

  it('turns a gradient luminosity mask (Inkscape/cairo stop opacity) into gradient stop opacities', () => {
    const fn = (c0: string, c1: string) => `/Function << /FunctionType 2 /Domain [0 1] /C0 [${c0}] /C1 [${c1}] /N 1 >>`;
    const objs = singlePage(
      '/Resources << /ExtGState << /M1 << /SMask << /Type /Mask /S /Luminosity /G 5 0 R >> >> >> ' +
        `/Shading << /C << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Extend [true true] ${fn('1 0 0', '0 0 1')} >> >> >>`,
      'q 0 0 100 100 re W n /M1 gs /C sh Q',
      [
        {
          dict:
            '/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Group << /S /Transparency >> /Resources << /Shading << /A ' +
            `<< /ShadingType 2 /ColorSpace /DeviceGray /Coords [0 0 100 0] /Extend [true true] ${fn('1', '0.25')} >> >> >>`,
          data: '/A sh',
        },
      ],
    );
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.warnings).toEqual([]);
    expect(drawing.items).toHaveLength(1);
    const p = drawing.items[0] as VectorPathItem;
    expectPoints(pointsOf(p), [[0, 100], [100, 100], [100, 0], [0, 0], []]);
    expect(p.fill).toEqual({
      type: 'linear',
      x1: 0,
      y1: 100,
      x2: 100,
      y2: 100,
      stops: [
        { offset: 0, color: '#ff0000' },
        { offset: 1, color: '#0000ff', opacity: 0.25 },
      ],
    });
  });

  it('applies a gradient mask to a solid fill and warns for masks it cannot express', () => {
    const objs = singlePage(
      '/Resources << /ExtGState << /M1 << /SMask << /S /Luminosity /G 5 0 R >> >> /M2 << /SMask << /S /Luminosity /G 6 0 R >> >> >> >>',
      'q /M1 gs 0 1 0 rg 0 0 100 100 re f Q q /M2 gs 0 0 1 rg 0 0 100 100 re f Q',
      [
        {
          dict:
            '/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources << /Pattern << /P << /PatternType 2 /Shading ' +
            '<< /ShadingType 3 /ColorSpace /DeviceGray /Coords [50 50 0 50 50 50] /Extend [true true] /Function << /FunctionType 2 /Domain [0 1] /C0 [1] /C1 [0] /N 1 >> >> >> >> >>',
          data: '/Pattern cs /P scn 0 0 100 100 re f',
        },
        { dict: '/Type /XObject /Subtype /Form /BBox [0 0 100 100]', data: '1 g 0 0 10 10 re f 20 20 10 10 re f' },
      ],
    );
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    const green = flatten(drawing.items).find(
      (i): i is VectorPathItem => i.type === 'path' && i.fill?.type === 'radial',
    );
    expect(green?.fill).toEqual({
      type: 'radial',
      cx: 50,
      cy: 50,
      r: 50,
      stops: [
        { offset: 0, color: '#00ff00' },
        { offset: 1, color: '#00ff00', opacity: 0 },
      ],
    });
    expect(drawing.warnings.some((w) => /soft mask.*too complex/i.test(w))).toBe(true);
  });
});

describe('importPdfAsVectorDrawing — images', () => {
  it('passes JPEG images through and re-encodes Flate RGB images with their soft mask as PNG', () => {
    const jpeg = base64ToBytes(TINY_JPEG_B64);
    const rgb = Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
    const alpha = Uint8Array.from([255, 128, 0, 64]);
    const content = 'q 40 0 0 30 10 20 cm /Im1 Do Q q 20 0 0 20 100 40 cm /Im2 Do Q';
    const objs = singlePage('/Resources << /XObject << /Im1 5 0 R /Im2 6 0 R >> >>', content, [
      { dict: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode', data: jpeg },
      { dict: '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 7 0 R', data: rgb, compress: true },
      { dict: '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8', data: alpha, compress: true },
    ]);
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.items).toHaveLength(2);
    const jpg = drawing.items[0] as VectorImageItem;
    expect(jpg).toMatchObject({ type: 'image', x: 10, y: 50, width: 40, height: 30, mimeType: 'image/jpeg', pixelWidth: 1, pixelHeight: 1 });
    expect(jpg.href).toBe(`data:image/jpeg;base64,${TINY_JPEG_B64}`);
    expect(jpg.transform).toBeUndefined();

    const png = drawing.items[1] as VectorImageItem;
    expect(png).toMatchObject({ type: 'image', x: 100, y: 40, width: 20, height: 20, mimeType: 'image/png', pixelWidth: 2, pixelHeight: 2 });
    expect(png.href.startsWith('data:image/png;base64,')).toBe(true);
    const decoded = decodePng(base64ToBytes(png.href.slice('data:image/png;base64,'.length)));
    expect(decoded.width).toBe(2);
    expect(Array.from(decoded.rgba)).toEqual([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 255, 255, 255, 64]);
  });

  it('decodes inline images, indexed colour and stencil image masks', () => {
    const content = [
      'q 2 0 0 1 0 0 cm BI /W 2 /H 1 /CS /RGB /BPC 8 ID \u00ff\u0000\u0000\u0000\u0000\u00ff EI Q',
      'q 4 0 0 1 0 10 cm BI /W 4 /H 1 /CS [/I /RGB 1 <00ff00 0000ff>] /BPC 1 ID \u0050 EI Q',
      'q 1 0 0 rg 8 0 0 1 0 20 cm BI /IM true /W 8 /H 1 ID \u000f EI Q',
    ].join('\n');
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(singlePage('', bytes(content))));
    expect(drawing.items).toHaveLength(3);
    const px = (i: number): number[] => Array.from(decodePng(base64ToBytes((drawing.items[i] as VectorImageItem).href.split(',')[1])).rgba);
    expect(px(0)).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
    // 0x50 = 0101 → green, blue, green, blue
    expect(px(1)).toEqual([0, 255, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
    // 0x0f: the first four samples are 0 → painted red, the rest transparent
    const mask = px(2);
    expect(mask.slice(0, 4)).toEqual([255, 0, 0, 255]);
    expect(mask[3 * 4 + 3]).toBe(255);
    expect(mask[4 * 4 + 3]).toBe(0);
    expect((drawing.items[2] as VectorImageItem).y).toBe(79);
  });

  it('keeps rotated images as a unit-square image with a transform', () => {
    const jpeg = base64ToBytes(TINY_JPEG_B64);
    const objs = singlePage('/Resources << /XObject << /Im1 5 0 R >> >>', 'q 0 30 -40 0 60 10 cm /Im1 Do Q', [
      { dict: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', data: jpeg },
    ]);
    const img = importPdfAsVectorDrawing(pdfClassic(objs)).drawing.items[0] as VectorImageItem;
    expect(img).toMatchObject({ x: 0, y: 0, width: 1, height: 1 });
    // unit square (y-down) → PDF image space (y-up) → page → viewBox
    expect(img.transform).toEqual([0, -30, 40, 0, 20, 90]);
  });
});

describe('importPdfAsVectorDrawing — forms, text encodings, rotation', () => {
  it('draws Form XObjects through their /Matrix and stops on recursion', () => {
    const objs = singlePage('/Resources << /XObject << /Fm1 5 0 R /Loop 6 0 R >> >>', '/Fm1 Do /Loop Do', [
      { dict: '/Type /XObject /Subtype /Form /BBox [0 0 50 50] /Matrix [2 0 0 2 10 10] /Resources << >>', data: '0 0 1 rg 0 0 10 10 re f' },
      { dict: '/Type /XObject /Subtype /Form /BBox [0 0 50 50] /Resources << /XObject << /Loop 6 0 R >> >>', data: '0 g 0 0 1 1 re f /Loop Do' },
    ]);
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    const first = drawing.items[0] as VectorPathItem;
    expect(first.fill).toEqual({ type: 'solid', color: '#0000ff' });
    expectPoints(pointsOf(first), [[10, 90], [30, 90], [30, 70], [10, 70], []]);
    expect(drawing.warnings.some((w) => /recursive/.test(w))).toBe(true);
  });

  it('applies transparency-group opacity and the form BBox clip', () => {
    const objs = singlePage(
      '/Resources << /XObject << /Fm1 5 0 R >> /ExtGState << /G << /ca 0.4 >> >> >>',
      '/G gs /Fm1 Do',
      [{ dict: '/Type /XObject /Subtype /Form /BBox [0 0 20 20] /Group << /S /Transparency >>', data: '1 0 0 rg 10 10 30 30 re f' }],
    );
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.items).toHaveLength(1);
    const g = drawing.items[0] as VectorGroupItem;
    expect(g.opacity).toBe(0.4);
    const inner = g.items[0] as VectorGroupItem;
    expect(inner.clip).toBeDefined();
    const rect = inner.items[0] as VectorPathItem;
    expect(rect.fillOpacity).toBeUndefined();
  });

  it('decodes Identity-H text through a ToUnicode CMap and /Differences glyph names', () => {
    const cmap = [
      '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
      '1 begincodespacerange <0000> <FFFF> endcodespacerange',
      '2 beginbfchar <0003> <00B5> <0004> <006D> endbfchar',
      '1 beginbfrange <0010> <0012> <0041> endbfrange',
      'endcmap end end',
    ].join('\n');
    const content = 'BT /F1 10 Tf 10 50 Td <000300040010> Tj ET BT /F2 10 Tf 10 20 Td (\\001\\002) Tj ET';
    const objs = singlePage('/Resources << /Font << /F1 5 0 R /F2 8 0 R >> >>', content, [
      '<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+ArialMT /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>',
      '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ABCDEF+ArialMT /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 >>',
      { dict: '', data: cmap },
      '<< /Type /Font /Subtype /Type1 /BaseFont /XYZABC+TimesNewRomanPS-BoldItalicMT /FirstChar 1 /LastChar 2 /Widths [500 500] /Encoding << /Differences [1 /alpha /Delta] >> >>',
    ]);
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    const texts = drawing.items as VectorTextItem[];
    expect(texts[0]).toMatchObject({ text: 'µmA', fontFamily: 'Arial', x: 10, y: 50, fontSize: 10 });
    expect(texts[0].fontWeight).toBeUndefined();
    expect(texts[1]).toMatchObject({ text: 'αΔ', fontFamily: 'Times New Roman', fontWeight: 'bold', fontStyle: 'italic', y: 80 });
  });

  it('merges kerned TJ runs, word gaps and font-subset switches into one text item', () => {
    // matplotlib / Word switch between subsets of one font in the middle of a line.
    const content = 'BT /F1 10 Tf 1 0 0 1 10 50 Tm [(N)20(euron)-280(1)] TJ /F2 10 Tf ( ) Tj /F1 10 Tf (mV) Tj ET';
    const objs = singlePage('/Resources << /Font << /F1 5 0 R /F2 6 0 R >> >>', content, [
      '<< /Type /Font /Subtype /Type1 /BaseFont /AAAAAA+Helvetica >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /BBBBBB+Helvetica >>',
    ]);
    const t = importPdfAsVectorDrawing(pdfClassic(objs)).drawing.items as VectorTextItem[];
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ text: 'Neuron 1 mV', x: 10, y: 50 });
  });

  it('applies /Rotate 90 to geometry and text', () => {
    const content = '1 0 0 rg 10 10 50 30 re f BT /F1 12 Tf 20 50 Td (Vm) Tj ET';
    const objs = singlePage('/Rotate 90 /Resources << /Font << /F1 5 0 R >> >>', content, ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']);
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(objs));
    expect(drawing.viewBox).toEqual({ x: 0, y: 0, width: 100, height: 200 });
    expect(drawing.intrinsicWidthMm).toBeCloseTo((100 * 25.4) / 72, 6);
    expectPoints(pointsOf(drawing.items[0] as VectorPathItem), [[10, 10], [10, 60], [40, 60], [40, 10], []]);
    const t = drawing.items[1] as VectorTextItem;
    expect(t).toMatchObject({ text: 'Vm', x: 0, y: 0, fontSize: 12, transform: [0, 1, -1, 0, 50, 20] });
  });
});

describe('importPdfAsVectorDrawing — errors', () => {
  it('rejects non-PDF bytes, encrypted PDFs and Illustrator files without PDF content', () => {
    expect(() => importPdfAsVectorDrawing(bytes('hello world'))).toThrow(VectorImportError);
    const enc = pdfClassic(singlePage('', '0 g 0 0 1 1 re f', ['<< /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -4 >>']), '/Encrypt 5 0 R');
    let err: unknown;
    try {
      importPdfAsVectorDrawing(enc);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(VectorImportError);
    expect((err as VectorImportError).code).toBe('encrypted');
    expect((err as Error).message).toMatch(/password-protected/);

    const ai = pdfClassic(
      singlePage(
        '/Resources << /Font << /F1 5 0 R >> >>',
        'BT /F1 10 Tf 10 50 Td (This is an Adobe Illustrator File that was saved without PDF Content.) Tj ET',
        ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
      ),
    );
    expect(() => importPdfAsVectorDrawing(ai)).toThrow(/Create PDF Compatible File/);
  });

  it('survives garbage content without hanging', () => {
    const junk = new Uint8Array(20000);
    let seed = 7;
    for (let i = 0; i < junk.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      junk[i] = seed & 255;
    }
    const { drawing } = importPdfAsVectorDrawing(pdfClassic(singlePage('', junk)));
    expect(Array.isArray(drawing.items)).toBe(true);
  });
});

describe('round trip with exportSceneToPdf', () => {
  it('re-imports paths and text of a Panelwise scene at their exported positions', () => {
    const k = MM_TO_PT;
    const scene: SceneDocument = {
      widthMm: 80,
      heightMm: 60,
      backgroundColor: '#ffffff',
      layers: [
        {
          id: 'data-points',
          nodes: [
            { kind: 'rect', x: 10, y: 10, width: 20, height: 15, fill: '#3366cc' },
            { kind: 'line', x1: 5, y1: 50, x2: 75, y2: 50, stroke: '#000000', strokeWidth: 0.25 },
            {
              kind: 'path',
              commands: [
                { op: 'M', x: 10, y: 40 },
                { op: 'C', x1: 20, y1: 30, x2: 30, y2: 30, x: 40, y: 40 },
              ],
              stroke: '#cc0000',
              strokeWidth: 0.5,
            },
            { kind: 'circle', cx: 60, cy: 20, r: 3, fill: '#00aa00', opacity: 0.5 },
            { kind: 'text', x: 12, y: 55, text: 'Time (s)', fontSizePt: 8, fill: '#111114' },
            { kind: 'text', x: 3, y: 30, text: 'Vm', fontSizePt: 8, fontWeight: 'bold', rotateDeg: -90 },
          ],
        },
      ],
    };
    const { drawing } = importPdfAsVectorDrawing(exportSceneToPdf(scene));
    expect(drawing.viewBox.width).toBeCloseTo(80 * k, 2);
    expect(drawing.viewBox.height).toBeCloseTo(60 * k, 2);
    expect(drawing.intrinsicWidthMm).toBeCloseTo(80, 2);
    const all = flatten(drawing.items);
    const paths = all.filter((i): i is VectorPathItem => i.type === 'path');
    const texts = all.filter((i): i is VectorTextItem => i.type === 'text');
    const tol = 0.01;

    const rect = paths.find((p) => p.fill && p.fill.type === 'solid' && p.fill.color === '#3366cc');
    expect(rect).toBeDefined();
    expectPoints(pointsOf(rect!), [[10 * k, 25 * k], [30 * k, 25 * k], [30 * k, 10 * k], [10 * k, 10 * k], []], tol);

    const line = paths.find((p) => p.stroke?.paint.type === 'solid' && p.stroke.paint.color === '#000000');
    expect(line).toBeDefined();
    expectPoints(pointsOf(line!), [[5 * k, 50 * k], [75 * k, 50 * k]], tol);
    expect(line!.stroke!.width).toBeCloseTo(0.25 * k, 2);

    const curve = paths.find((p) => p.stroke?.paint.type === 'solid' && p.stroke.paint.color === '#cc0000');
    expect(curve).toBeDefined();
    expectPoints(pointsOf(curve!), [[10 * k, 40 * k], [20 * k, 30 * k, 30 * k, 30 * k, 40 * k, 40 * k]], tol);

    const dot = paths.find((p) => p.fill && p.fill.type === 'solid' && p.fill.color === '#00aa00');
    expect(dot).toBeDefined();
    expect(dot!.fillOpacity).toBe(0.5);
    expectPoints([pointsOf(dot!)[0]], [[63 * k, 20 * k]], tol);

    const label = texts.find((t) => t.text === 'Time (s)');
    expect(label).toBeDefined();
    expect(Math.abs(label!.x - 12 * k)).toBeLessThanOrEqual(tol);
    expect(Math.abs(label!.y - 55 * k)).toBeLessThanOrEqual(tol);
    expect(label!.fontSize).toBeCloseTo(8, 3);
    expect(label!.fill).toEqual({ type: 'solid', color: '#111114' });
    expect(label!.transform).toBeUndefined();

    const vm = texts.find((t) => t.text === 'Vm');
    expect(vm).toBeDefined();
    expect(vm!.fontWeight).toBe('bold');
    const m = vm!.transform!;
    expect(m.slice(0, 4).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, -1, 1, 0]);
    expect(Math.abs(m[4] - 3 * k)).toBeLessThanOrEqual(tol);
    expect(Math.abs(m[5] - 30 * k)).toBeLessThanOrEqual(tol);
  });
});

describe('EPS', () => {
  function dosEps(ps: Uint8Array, tiff: Uint8Array | null): Uint8Array {
    const header = new Uint8Array(30);
    const dv = new DataView(header.buffer);
    header.set([0xc5, 0xd0, 0xd3, 0xc6]);
    dv.setUint32(4, 30, true);
    dv.setUint32(8, ps.length, true);
    dv.setUint32(20, tiff ? 30 + ps.length : 0, true);
    dv.setUint32(24, tiff ? tiff.length : 0, true);
    dv.setUint16(28, 0xffff, true);
    return concat([header, ps, tiff ?? new Uint8Array(0)]);
  }
  const PS = bytes('%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\nnewpath 0 0 moveto 10 10 lineto stroke\nshowpage\n%%EOF\n');
  const TIFF = Uint8Array.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0]);

  it('extracts the TIFF preview of a DOS EPS and explains that PostScript cannot be imported', () => {
    const eps = dosEps(PS, TIFF);
    expect(Array.from(extractEpsPreviewTiff(eps)!)).toEqual(Array.from(TIFF));
    expect(extractEpsPreviewTiff(PS)).toBeNull();
    let err: unknown;
    try {
      importEpsAsVectorDrawing(eps);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(VectorImportError);
    expect((err as VectorImportError).code).toBe('eps-unsupported');
    expect((err as Error).message).toMatch(/EPS import is limited/);
    expect((err as Error).message).toMatch(/as PDF \(or SVG\)/);
    expect((err as Error).message).toMatch(/TIFF preview/);
    // Plain EPS (no binary header): same message, no preview sentence; the PDF entry point delegates.
    expect(() => importPdfAsVectorDrawing(PS)).toThrow(/EPS import is limited/);
    let plainMessage = '';
    try {
      importEpsAsVectorDrawing(PS);
    } catch (e) {
      plainMessage = (e as Error).message;
    }
    expect(plainMessage).toMatch(/EPS import is limited/);
    expect(plainMessage).not.toMatch(/TIFF preview/);
  });

  it('imports the PDF embedded in an EPS', () => {
    const pdf = pdfClassic(singlePage('', '1 0 0 rg 0 0 10 10 re f'));
    const eps = dosEps(concat([bytes('%!PS-Adobe-3.0 EPSF-3.0\n%%BeginData\n'), pdf, bytes('%%EndData\n%%EOF\n')]), null);
    const { drawing } = importEpsAsVectorDrawing(eps);
    expect((drawing.items[0] as VectorPathItem).fill).toEqual({ type: 'solid', color: '#ff0000' });
    expect(drawing.warnings[0]).toMatch(/embedded in this EPS/);
  });
});
