/**
 * Zip files read and written with the browser's (or Node's) own compression, which works beside
 * the window instead of freezing it. Every function answers null when that compression is missing
 * or the file is out of the ordinary; the caller then uses the plain JavaScript way.
 */

export interface ZipEntry {
  path: string;
  bytes: Uint8Array;
  /** Kept as it is: pictures that are already compressed. */
  store?: boolean;
}

type Maker = new (format: 'gzip' | 'deflate-raw') => unknown;
interface Native {
  CompressionStream?: Maker;
  DecompressionStream?: Maker;
  Blob?: new (parts: Uint8Array[]) => { stream(): { pipeThrough(t: unknown): unknown } };
  Response?: new (body: unknown) => { arrayBuffer(): Promise<ArrayBuffer> };
}
const native = globalThis as unknown as Native;

async function through(make: Maker, format: 'gzip' | 'deflate-raw', bytes: Uint8Array): Promise<Uint8Array> {
  const out = new native.Blob!([bytes]).stream().pipeThrough(new make(format));
  return new Uint8Array(await new native.Response!(out).arrayBuffer());
}

/** The most a zip read here may unpack to, all its files together. */
export const MAX_ZIP_UNPACKED_BYTES = 4 * 1024 * 1024 * 1024;

interface ChunkReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(): Promise<void>;
}

/**
 * A deflated zip entry, inflated into a buffer of the size the zip declares for it. Unpacking
 * stops as soon as more than that comes out: a file cannot unpack to more than it says.
 */
async function inflateExactly(make: Maker, bytes: Uint8Array, size: number): Promise<Uint8Array> {
  const stream = new native.Blob!([bytes]).stream().pipeThrough(new make('deflate-raw')) as { getReader(): ChunkReader };
  const reader = stream.getReader();
  const out = new Uint8Array(size);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    if (at + value.length > size) {
      void reader.cancel().catch(() => undefined);
      throw new Error('size differs');
    }
    out.set(value, at);
    at += value.length;
  }
  if (at !== size) throw new Error('size differs');
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Deflated bytes and checksum of an entry. gzip carries both, so the checksum costs nothing. */
async function deflated(e: ZipEntry): Promise<{ method: 0 | 8; body: Uint8Array; crc: number }> {
  if (!e.store && e.bytes.length > 0) {
    const gz = await through(native.CompressionStream!, 'gzip', e.bytes);
    const plainHeader = gz.length > 18 && gz[0] === 0x1f && gz[1] === 0x8b && gz[2] === 8 && gz[3] === 0;
    const end = view(gz);
    if (!plainHeader || end.getUint32(gz.length - 4, true) !== e.bytes.length) throw new Error('unexpected gzip output');
    const body = gz.subarray(10, gz.length - 8);
    if (body.length < e.bytes.length) return { method: 8, body, crc: end.getUint32(gz.length - 8, true) };
  }
  return { method: 0, body: e.bytes, crc: crc32(e.bytes) };
}

/** 2000-01-01 00:00 in the zip format's own date: the same project always gives the same file. */
const DATE = (20 << 9) | (1 << 5) | 1;

/** Write a zip file, entries in the given order. */
export async function writeZipNative(entries: readonly ZipEntry[]): Promise<Uint8Array | null> {
  if (!native.CompressionStream || !native.Blob || !native.Response || entries.length > 0xfffe) return null;
  try {
    const packed = await Promise.all(entries.map(deflated));
    const names = entries.map((e) => new TextEncoder().encode(e.path));
    const size = entries.reduce((n, _e, i) => n + 30 + 46 + 2 * names[i]!.length + packed[i]!.body.length, 22);
    if (size > 0xfffffffe || entries.some((e) => e.bytes.length > 0xfffffffe)) return null;
    const out = new Uint8Array(size);
    const v = view(out);
    /** The fields both headers of an entry share. */
    const common = (at: number, i: number) => {
      const p = packed[i]!;
      v.setUint16(at, 20, true); // needs zip 2.0
      v.setUint16(at + 2, names[i]!.length === entries[i]!.path.length ? 0 : 0x800, true); // UTF-8 name
      v.setUint16(at + 4, p.method, true);
      v.setUint16(at + 8, DATE, true);
      v.setUint32(at + 10, p.crc, true);
      v.setUint32(at + 14, p.body.length, true);
      v.setUint32(at + 18, entries[i]!.bytes.length, true);
      v.setUint16(at + 22, names[i]!.length, true);
    };
    let at = 0;
    const starts = entries.map((_e, i) => {
      const start = at;
      v.setUint32(at, 0x04034b50, true);
      common(at + 4, i);
      out.set(names[i]!, at + 30);
      out.set(packed[i]!.body, at + 30 + names[i]!.length);
      at += 30 + names[i]!.length + packed[i]!.body.length;
      return start;
    });
    const directory = at;
    entries.forEach((_e, i) => {
      v.setUint32(at, 0x02014b50, true);
      v.setUint16(at + 4, 20, true);
      common(at + 6, i);
      v.setUint32(at + 42, starts[i]!, true);
      out.set(names[i]!, at + 46);
      at += 46 + names[i]!.length;
    });
    v.setUint32(at, 0x06054b50, true);
    v.setUint16(at + 8, entries.length, true);
    v.setUint16(at + 10, entries.length, true);
    v.setUint32(at + 12, at - directory, true);
    v.setUint32(at + 16, directory, true);
    return out;
  } catch {
    return null;
  }
}

/** Read every file of a zip. */
export async function readZipNative(bytes: Uint8Array): Promise<Record<string, Uint8Array> | null> {
  if (!native.DecompressionStream || !native.Blob || !native.Response || bytes.length < 22) return null;
  try {
    const v = view(bytes);
    let end = bytes.length - 22;
    while (end >= 0 && end > bytes.length - 22 - 0x10000 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0 || v.getUint32(end, true) !== 0x06054b50) return null;
    const count = v.getUint16(end + 10, true);
    let at = v.getUint32(end + 16, true);
    if (count === 0xffff || at === 0xffffffff) return null; // the 64-bit form
    // The whole list is checked before anything is unpacked.
    const entries: Array<{ name: string; deflated: boolean; body: Uint8Array; fullSize: number }> = [];
    let declared = 0;
    for (let i = 0; i < count; i++) {
      if (v.getUint32(at, true) !== 0x02014b50) return null;
      const flags = v.getUint16(at + 8, true);
      const method = v.getUint16(at + 10, true);
      const packedSize = v.getUint32(at + 20, true);
      const fullSize = v.getUint32(at + 24, true);
      const nameLength = v.getUint16(at + 28, true);
      const start = v.getUint32(at + 42, true);
      const rawName = bytes.subarray(at + 46, at + 46 + nameLength);
      const plainName = rawName.every((c) => c < 0x80);
      // Encrypted, 64-bit, or a name in an unknown alphabet: not ours.
      if (flags & 1 || packedSize === 0xffffffff || fullSize === 0xffffffff || start === 0xffffffff || (!plainName && !(flags & 0x800))) return null;
      if (method !== 0 && method !== 8) return null;
      declared += fullSize;
      if (declared > MAX_ZIP_UNPACKED_BYTES) return null; // the caller's own reader says why
      const name = new TextDecoder().decode(rawName);
      const from = start + 30 + v.getUint16(start + 26, true) + v.getUint16(start + 28, true);
      if (v.getUint32(start, true) !== 0x04034b50 || from + packedSize > bytes.length) return null;
      if (method === 0 && packedSize !== fullSize) return null;
      entries.push({ name, deflated: method === 8, body: bytes.subarray(from, from + packedSize), fullSize });
      at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    const make = native.DecompressionStream;
    const files = entries.map(
      async (e): Promise<[string, Uint8Array]> => [e.name, e.deflated ? await inflateExactly(make, e.body, e.fullSize) : e.body],
    );
    // allSettled: every unpacking has ended, and none is left to fail unseen, before the answer.
    const done = await Promise.allSettled(files);
    const out: Record<string, Uint8Array> = {};
    for (const d of done) {
      if (d.status === 'rejected') return null;
      out[d.value[0]] = d.value[1];
    }
    return out;
  } catch {
    return null;
  }
}
