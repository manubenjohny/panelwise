/**
 * PDF export: the page's drawing commands were written as plain text, although pictures were
 * already Flate-compressed. They are compressed now; everything else in the file is unchanged.
 * `compressContent: false` writes the commands as before, which is what these tests compare with.
 */
import { describe, expect, it } from 'vitest';
import { unzlibSync } from 'fflate';
import type { SceneDocument, SceneNode } from '@sigcurve/stat-core';
import { exportSceneToPdf } from '../src/export/pdf.js';
import { encodeRgbaToPng } from '../src/export/raster.js';
import { importPdfAsVectorDrawing } from '../src/import/pdf-vector.js';
import { pdfPageContent, pdfPlainText } from './audit-fix-pdf-text.js';

const binary = (b: Uint8Array): string => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('latin1');

interface PdfObject {
  dict: string;
  stream: Uint8Array | null;
  /** The object's bytes, from `N 0 obj` to the end of `endobj`. */
  bytes: Uint8Array;
}

/** The objects of a file, found through its xref table (every offset must point at its object). */
function objectsOf(pdf: Uint8Array): { header: string; objects: PdfObject[]; trailer: string } {
  const text = binary(pdf);
  const xrefAt = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
  expect(text.startsWith('xref\n', xrefAt)).toBe(true);
  const lines = text.slice(xrefAt).split('\n');
  const count = Number(lines[1]!.split(' ')[1]);
  const offsets = Array.from({ length: count - 1 }, (_, i) => Number(lines[3 + i]!.slice(0, 10)));
  const objects = offsets.map((off, i) => {
    const head = `${i + 1} 0 obj\n`;
    expect(text.startsWith(head, off), `object ${i + 1}`).toBe(true);
    const end = i + 1 < offsets.length ? offsets[i + 1]! : xrefAt;
    const body = text.slice(off + head.length, end);
    const streamAt = body.indexOf('\nstream\n');
    if (streamAt < 0) return { dict: body.replace(/\nendobj\n$/, ''), stream: null, bytes: pdf.subarray(off, end) };
    const dict = body.slice(0, streamAt);
    const start = off + head.length + streamAt + '\nstream\n'.length;
    const length = Number(/\/Length (\d+)/.exec(dict)![1]);
    // The data is followed by `endstream`, with or without a line end before it.
    expect(text.slice(start + length, start + length + 10)).toMatch(/^\n?endstream/);
    return { dict, stream: pdf.subarray(start, start + length), bytes: pdf.subarray(off, end) };
  });
  return { header: text.slice(0, offsets[0]), objects, trailer: text.slice(xrefAt).replace(/\d{10} 00000 n \n/g, '').replace(/startxref\n\d+/, 'startxref') };
}

/** A small picture as a data address: 3 × 2 pixels, one of them half transparent. */
function picture(): string {
  const rgba = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 128, 10, 20, 30, 255, 200, 200, 0, 255, 0, 0, 0, 255]);
  return `data:image/png;base64,${Buffer.from(encodeRgbaToPng(3, 2, rgba, 72)).toString('base64')}`;
}

/** Shapes, text (bold, small characters, Greek), a clip, see-through fills, a picture and a drawing. */
function mixedScene(): SceneDocument {
  const nodes: SceneNode[] = [
    { kind: 'rect', x: 5, y: 5, width: 30, height: 20, fill: '#0072b2', stroke: '#111114', strokeWidth: 0.3 },
    { kind: 'line', x1: 5, y1: 50, x2: 95, y2: 50, stroke: '#111114', strokeWidth: 0.25, strokeDasharray: [1, 0.5] },
    { kind: 'circle', cx: 60, cy: 20, r: 4, fill: '#d55e00', opacity: 0.4 },
    { kind: 'polyline', points: [[10, 40], [20, 32], [30, 44], [40, 30]], stroke: '#009e73', strokeWidth: 0.4 },
    { kind: 'polygon', points: [[70, 40], [80, 30], [90, 44]], fill: '#cc79a7', fillOpacity: 0.5, stroke: 'none' },
    { kind: 'text', x: 50, y: 56, text: 'Dose (µM), K_{d} α', fontSizePt: 8, textAnchor: 'middle', fill: '#111114' },
    { kind: 'text', x: 3, y: 30, text: 'Response', fontSizePt: 8, fontWeight: 'bold', rotateDeg: -90, fill: '#111114' },
    { kind: 'group', clipId: 'box', translateX: 2, children: [{ kind: 'rect', x: 40, y: 5, width: 40, height: 40, fill: '#f0e442', stroke: 'none' }] },
    { kind: 'image', x: 70, y: 5, width: 15, height: 10, href: picture(), pixelWidth: 3, pixelHeight: 2 },
    {
      kind: 'vector',
      x: 5,
      y: 28,
      width: 10,
      height: 10,
      drawing: {
        viewBox: { x: 0, y: 0, width: 10, height: 10 },
        warnings: [],
        items: [
          {
            type: 'path',
            commands: [{ op: 'M', x: 1, y: 1 }, { op: 'C', x1: 4, y1: 0, x2: 8, y2: 4, x: 9, y: 9 }, { op: 'L', x: 1, y: 9 }, { op: 'Z' }],
            fill: { type: 'solid', color: '#56b4e9' },
            stroke: null,
          },
        ],
      },
    },
  ];
  return {
    widthMm: 100,
    heightMm: 60,
    backgroundColor: '#ffffff',
    clips: [{ id: 'box', x: 45, y: 10, width: 20, height: 20 }],
    layers: [{ id: 'data', nodes }],
  };
}

/** A graph with many marks: where the size of the drawing commands matters. */
function manyMarks(count: number): SceneDocument {
  const nodes: SceneNode[] = [];
  for (let i = 0; i < count; i++) {
    const x = 5 + ((i * 37) % 900) / 10;
    const y = 5 + ((i * 91) % 500) / 10;
    nodes.push({ kind: 'circle', cx: x, cy: y, r: 0.6, fill: '#0072b2', stroke: '#111114', strokeWidth: 0.1 });
  }
  return { widthMm: 100, heightMm: 60, backgroundColor: '#ffffff', layers: [{ id: 'data', nodes }] };
}

describe('PDF export compresses the page\'s drawing commands', () => {
  const doc = mixedScene();
  const packed = exportSceneToPdf(doc);
  const plain = exportSceneToPdf(doc, { compressContent: false });

  it('the compressed commands inflate to exactly the commands written without compression', () => {
    const a = objectsOf(packed);
    const b = objectsOf(plain);
    const content = 6; // object 7: the page's /Contents
    expect(b.objects[2]!.dict).toContain('/Contents 7 0 R');

    expect(b.objects[content]!.dict).toBe(`<< /Length ${b.objects[content]!.stream!.length} >>`);
    expect(a.objects[content]!.dict).toBe(`<< /Filter /FlateDecode /Length ${a.objects[content]!.stream!.length} >>`);
    const inflated = unzlibSync(a.objects[content]!.stream!);
    expect(Buffer.from(inflated).equals(Buffer.from(b.objects[content]!.stream!))).toBe(true);

    // The commands are the usual ones: text, shapes, a clip, a see-through state, the picture.
    const commands = binary(inflated);
    expect(commands).toMatch(/BT \/F1 8 Tf .* Tj ET/);
    expect(commands).toMatch(/ re W n\n/);
    expect(commands).toMatch(/\/GS\d+ gs\n/);
    expect(commands).toMatch(/\/Im1 Do\n/);
    expect(commands.endsWith('\n')).toBe(true);
    // The test helpers read the same text from the file as a user gets it.
    expect(pdfPageContent(packed).text).toBe(commands);
    expect(pdfPlainText(packed)).toContain(commands);
  });

  it('leaves every other object, the header and the trailer byte for byte the same', () => {
    const a = objectsOf(packed);
    const b = objectsOf(plain);
    expect(a.header).toBe(b.header);
    expect(a.trailer).toBe(b.trailer);
    expect(a.objects).toHaveLength(b.objects.length);
    // Fonts, the page, alpha states, pictures (with their soft mask) and extra fonts.
    expect(a.objects.length).toBeGreaterThanOrEqual(11);
    a.objects.forEach((obj, i) => {
      if (i === 6) return;
      expect(Buffer.from(obj.bytes).equals(Buffer.from(b.objects[i]!.bytes)), `object ${i + 1}`).toBe(true);
    });
    expect(a.objects.some((o) => /\/Subtype \/Image/.test(o.dict) && /\/SMask/.test(o.dict))).toBe(true);
    expect(a.objects.some((o) => /\/BaseFont \/Symbol/.test(o.dict))).toBe(true);
  });

  it('is what the exporter writes unless asked otherwise', () => {
    const file = binary(packed);
    expect(file).toContain('7 0 obj\n<< /Filter /FlateDecode /Length ');
    expect(file).not.toContain(' Tj ET');
    expect(binary(plain)).toContain(' Tj ET');
    expect(Buffer.from(exportSceneToPdf(doc, {})).equals(Buffer.from(packed))).toBe(true);
    expect(Buffer.from(exportSceneToPdf(doc, { compressContent: true })).equals(Buffer.from(packed))).toBe(true);
  });

  it('makes the file of a figure with many marks several times smaller', () => {
    const marks = manyMarks(4000);
    const small = exportSceneToPdf(marks);
    const large = exportSceneToPdf(marks, { compressContent: false });
    expect(large.length).toBeGreaterThan(500_000);
    expect(small.length).toBeLessThan(large.length / 3);
    const inflated = unzlibSync(objectsOf(small).objects[6]!.stream!);
    expect(Buffer.from(inflated).equals(Buffer.from(objectsOf(large).objects[6]!.stream!))).toBe(true);
  });

  it('the PDF importer reads the compressed file exactly as it reads the plain one', () => {
    const fromPacked = importPdfAsVectorDrawing(packed);
    const fromPlain = importPdfAsVectorDrawing(plain);
    expect(fromPacked.drawing.warnings).toEqual(fromPlain.drawing.warnings);
    expect(JSON.stringify(fromPacked.drawing)).toBe(JSON.stringify(fromPlain.drawing));
    const kinds = JSON.stringify(fromPacked.drawing.items);
    expect(kinds).toContain('"type":"text"');
    expect(kinds).toContain('"type":"image"');
    expect(kinds).toContain('Response');
    expect(fromPacked.drawing.viewBox.width).toBeCloseTo((100 * 72) / 25.4, 3);
  });

  it('writes a valid file for an empty page too', () => {
    const empty = exportSceneToPdf({ widthMm: 10, heightMm: 10, layers: [] });
    const objects = objectsOf(empty).objects;
    expect(binary(unzlibSync(objects[6]!.stream!))).toBe('\n');
    expect(importPdfAsVectorDrawing(empty).drawing.items).toEqual([]);
  });
});
