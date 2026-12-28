/**
 * Test helper (not a test): reads the drawing commands of an exported PDF.
 *
 * `exportSceneToPdf` writes the page's drawing commands Flate-compressed, so a test that looks
 * for operators or text (`BT`, `Tj`, ` re`) cannot search the file's bytes directly. These
 * helpers put the commands back as plain text, from the file exactly as a user gets it.
 */

import { unzlibSync } from 'fflate';

/** One character per byte, so a place in the text is the same place in the file. */
function binaryText(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
}

interface CompressedTextStream {
  /** Where the stream's data starts and ends in the file. */
  start: number;
  end: number;
  /** The stream's dictionary, as written. */
  dict: string;
  /** The inflated data. */
  text: string;
}

/** The Flate-compressed streams that are not pictures: the page's drawing commands. */
function compressedTextStreams(pdf: Uint8Array): CompressedTextStream[] {
  const file = binaryText(pdf);
  const found: CompressedTextStream[] = [];
  let after = 0;
  for (const m of file.matchAll(/\d+ 0 obj\n(<<.*>>)\nstream\n/g)) {
    const dict = m[1]!;
    const start = m.index! + m[0].length;
    const length = Number(/\/Length (\d+)/.exec(dict)?.[1]);
    // Bytes of an earlier stream that happen to look like an object are not one.
    if (start < after || !Number.isInteger(length)) continue;
    after = start + length;
    if (!/\/Filter \/FlateDecode/.test(dict) || /\/Subtype \/Image/.test(dict)) continue;
    found.push({ start, end: start + length, dict, text: binaryText(unzlibSync(pdf.subarray(start, start + length))) });
  }
  return found;
}

/**
 * The PDF as text with the page's drawing commands inflated in place. Dictionaries, fonts and
 * pictures read as they are in the file. Use the file's own bytes for byte offsets (xref).
 */
export function pdfPlainText(pdf: Uint8Array): string {
  const file = binaryText(pdf);
  let out = '';
  let from = 0;
  for (const s of compressedTextStreams(pdf)) {
    out += file.slice(from, s.start) + s.text;
    from = s.end;
  }
  return out + file.slice(from);
}

/** The page's drawing commands alone, and the dictionary of their stream. */
export function pdfPageContent(pdf: Uint8Array): { dict: string; text: string } {
  const streams = compressedTextStreams(pdf);
  if (streams.length !== 1) throw new Error(`Expected one compressed content stream, found ${streams.length}`);
  return { dict: streams[0]!.dict, text: streams[0]!.text };
}
