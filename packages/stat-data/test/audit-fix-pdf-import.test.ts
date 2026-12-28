/**
 * PDF import, two defects in the stream filters:
 * - ASCII85: each `z` stands for four zero bytes, but the output was sized as if every character
 *   gave at most 4/5 of a byte, so a stream with runs of zeros lost its tail;
 * - predictor: the row buffers were sized straight from the file's `/Columns`.
 */
import { describe, expect, it } from 'vitest';
import { unzlibSync, zlibSync } from 'fflate';
import type { VectorImageItem, VectorPathItem } from '@sigcurve/stat-core';
import { importPdfAsVectorDrawing } from '../src/import/pdf-vector.js';

// ------------------------------------------------------------------ a tiny PDF writer

type Obj = string | { dict: string; data: Uint8Array };

function latin1Bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function pdfOf(objs: Obj[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let pos = 0;
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === 'string' ? latin1Bytes(b) : b;
    chunks.push(bytes);
    pos += bytes.length;
  };
  push('%PDF-1.4\n');
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pos);
    if (typeof o === 'string') push(`${i + 1} 0 obj\n${o}\nendobj\n`);
    else {
      push(`${i + 1} 0 obj\n<< ${o.dict} /Length ${o.data.length} >>\nstream\n`);
      push(o.data);
      push('\nendstream\nendobj\n');
    }
  });
  const xref = pos;
  push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) push(`${String(off).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(pos);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/** A 200 × 100 pt page with the given content stream and extra objects (numbered from 5). */
function pageOf(content: Obj, resources = '', extra: Obj[] = []): Uint8Array {
  return pdfOf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R ${resources} >>`,
    content,
    ...extra,
  ]);
}

/** ASCII85 as PDF writers produce it: `z` for four zero bytes, `~>` at the end. */
function ascii85(data: Uint8Array): Uint8Array {
  let out = '';
  for (let i = 0; i < data.length; i += 4) {
    const n = Math.min(4, data.length - i);
    let v = 0;
    for (let k = 0; k < 4; k++) v = v * 256 + (k < n ? data[i + k]! : 0);
    if (n === 4 && v === 0) {
      out += 'z';
      continue;
    }
    const digits: number[] = [];
    for (let k = 0; k < 5; k++) {
      digits.unshift(v % 85);
      v = Math.floor(v / 85);
    }
    out += digits
      .slice(0, n + 1)
      .map((d) => String.fromCharCode(d + 33))
      .join('');
  }
  return latin1Bytes(`${out}~>`);
}

/** Grey values of an imported picture (it comes back as an RGBA PNG). */
function greyPixels(item: VectorImageItem): number[] {
  const png = Uint8Array.from(Buffer.from(item.href.split(',')[1]!, 'base64'));
  const dv = new DataView(png.buffer);
  const width = dv.getUint32(16);
  const height = dv.getUint32(20);
  const idat: number[] = [];
  for (let p = 8; p < png.length; ) {
    const len = dv.getUint32(p);
    if (String.fromCharCode(...png.subarray(p + 4, p + 8)) === 'IDAT') idat.push(...png.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = unzlibSync(Uint8Array.from(idat));
  const out: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = y * (width * 4 + 1) + 1 + x * 4;
      expect([raw[o + 1], raw[o + 2], raw[o + 3]]).toEqual([raw[o], raw[o], 255]);
      out.push(raw[o]!);
    }
  }
  return out;
}

const DRAW_PICTURE = latin1Bytes('q 160 0 0 80 20 10 cm /Im1 Do Q');
const picture = (width: number, height: number, encoded: Uint8Array): Obj => ({
  dict: `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCII85Decode`,
  data: encoded,
});
const importPicture = (width: number, height: number, pixels: Uint8Array) =>
  importPdfAsVectorDrawing(
    pageOf({ dict: '', data: DRAW_PICTURE }, '/Resources << /XObject << /Im1 5 0 R >> >>', [picture(width, height, ascii85(pixels))]),
  );

describe('PDF import: ASCII85 streams with runs of zeros', () => {
  it('decodes every byte of a picture that is mostly zeros', () => {
    // 16 × 40 grey picture: 37 black rows, then three rows of other values.
    const pixels = new Uint8Array(16 * 40);
    for (let i = 16 * 37; i < pixels.length; i++) pixels[i] = 1 + ((i * 37) % 251);
    const encoded = ascii85(pixels);
    // The file really is the case in question: far fewer characters than 5/4 of the bytes.
    expect(String.fromCharCode(...encoded).split('z').length - 1).toBe((16 * 37) / 4);
    expect(encoded.length).toBeLessThan(pixels.length / 2);

    const { drawing } = importPicture(16, 40, pixels);
    expect(drawing.warnings).toEqual([]);
    expect(drawing.items).toHaveLength(1);
    const item = drawing.items[0] as VectorImageItem;
    expect([item.pixelWidth, item.pixelHeight]).toEqual([16, 40]);
    expect(greyPixels(item)).toEqual(Array.from(pixels));
  });

  it('keeps the drawing that follows a long run of zero bytes in the page content', () => {
    // Zero bytes are white space in a content stream; the rectangle comes after 4,000 of them.
    const ops = latin1Bytes('1 0 0 rg 10 10 50 30 re f');
    const content = new Uint8Array(4000 + ops.length);
    content.set(ops, 4000);
    const { drawing } = importPdfAsVectorDrawing(pageOf({ dict: '/Filter /ASCII85Decode', data: ascii85(content) }));
    expect(drawing.warnings).toEqual([]);
    expect(drawing.items).toHaveLength(1);
    expect((drawing.items[0] as VectorPathItem).fill).toEqual({ type: 'solid', color: '#ff0000' });
  });

  it('decodes a stream without zeros exactly as before', () => {
    const pixels = Uint8Array.from({ length: 6 * 5 }, (_, i) => 3 + ((i * 53) % 250));
    const encoded = ascii85(pixels);
    expect(String.fromCharCode(...encoded)).not.toContain('z');
    const { drawing } = importPicture(6, 5, pixels);
    expect(drawing.warnings).toEqual([]);
    expect(greyPixels(drawing.items[0] as VectorImageItem)).toEqual(Array.from(pixels));
  });

  it('decodes a last group of fewer than five characters', () => {
    // 7 pixels: one full group and one of three bytes (four characters).
    const pixels = Uint8Array.from([0, 0, 0, 0, 9, 200, 31]);
    const { drawing } = importPicture(7, 1, pixels);
    expect(greyPixels(drawing.items[0] as VectorImageItem)).toEqual(Array.from(pixels));
  });
});

describe('PDF import: predictor row length', () => {
  const OPS = '0 0 1 rg 10 10 50 30 re f';

  /** Rows of `columns` bytes, each stored with the PNG "Up" filter. */
  function pngUpRows(text: string, columns: number): Uint8Array {
    const padded = text.padEnd(Math.ceil(text.length / columns) * columns, ' ');
    const out: number[] = [];
    for (let r = 0; r * columns < padded.length; r++) {
      out.push(2);
      for (let i = 0; i < columns; i++) {
        const above = r === 0 ? 0 : padded.charCodeAt((r - 1) * columns + i);
        out.push((padded.charCodeAt(r * columns + i) - above) & 0xff);
      }
    }
    return Uint8Array.from(out);
  }

  it('still undoes a predictor whose rows fit the stream', () => {
    const data = zlibSync(pngUpRows(OPS, 5));
    const { drawing } = importPdfAsVectorDrawing(
      pageOf({ dict: '/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 5 >>', data }),
    );
    expect(drawing.warnings).toEqual([]);
    expect(drawing.items).toHaveLength(1);
    expect((drawing.items[0] as VectorPathItem).fill).toEqual({ type: 'solid', color: '#0000ff' });
  });

  it('gives up on a stream whose /Columns is far longer than the stream, without allocating it', () => {
    // One row of filter "None": with a row length of 50 MB the old code allocated two such buffers.
    const data = zlibSync(Uint8Array.from([0, ...latin1Bytes(OPS)]));
    const { drawing } = importPdfAsVectorDrawing(
      pageOf({ dict: '/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 50000000 >>', data }),
    );
    expect(drawing.warnings).toContain('Part of the page content could not be decoded and was skipped.');
    expect(drawing.items).toHaveLength(0);
  });

  it('does the same for a /Columns no buffer could hold', () => {
    const data = zlibSync(Uint8Array.from([0, ...latin1Bytes(OPS)]));
    const t0 = performance.now();
    const { drawing } = importPdfAsVectorDrawing(
      pageOf({ dict: '/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 4 /BitsPerComponent 16 /Columns 9000000000000 >>', data }),
    );
    expect(drawing.warnings).toContain('Part of the page content could not be decoded and was skipped.');
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
