/**
 * Inflating with a ceiling. A few kilobytes of compressed data can unpack to gigabytes; a reader
 * that takes files from outside names the most it is prepared to hold, and the unpacking stops
 * on the way instead of after the memory is gone.
 */
import { Inflate, Unzlib } from 'fflate';

/** Compressed data unpacks to more than the reader allows. */
export class UnpacksTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Compressed data unpacks to more than ${Math.round(maxBytes / (1024 * 1024))} MB`);
    this.name = 'UnpacksTooLargeError';
  }
}

/** The input is handed over in pieces of this size, so the output is looked at as it grows. */
const STEP = 1 << 16;

/**
 * The inflated bytes of `data` (`zlib`: with the two-byte header and checksum; `raw`: a bare
 * deflate stream). Throws `UnpacksTooLargeError` once more than `maxBytes` has come out, and
 * what the plain inflate throws for damaged data.
 */
export function inflateCapped(data: Uint8Array, format: 'zlib' | 'raw', maxBytes: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const take = (chunk: Uint8Array): void => {
    total += chunk.length;
    if (total > maxBytes) throw new UnpacksTooLargeError(maxBytes);
    if (chunk.length > 0) chunks.push(chunk);
  };
  const stream = format === 'zlib' ? new Unzlib(take) : new Inflate(take);
  if (data.length === 0) stream.push(data, true);
  for (let at = 0; at < data.length; at += STEP) {
    stream.push(data.subarray(at, Math.min(data.length, at + STEP)), at + STEP >= data.length);
  }
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
