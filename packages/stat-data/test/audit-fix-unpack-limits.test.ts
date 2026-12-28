import { describe, expect, it } from 'vitest';
import { deflateSync, strToU8, zipSync, zlibSync } from 'fflate';
import { createEmptyWorkspace } from '@sigcurve/stat-core';
import { inflateCapped, UnpacksTooLargeError } from '../src/codecs/capped-inflate';
import { MAX_ZIP_UNPACKED_BYTES, readZipNative } from '../src/codecs/native-zip';
import { packWorkspace, readProjectBytes, safeReadProjectBytes, safeReadProjectBytesAsync } from '../src/codecs/project-package';

/** Bytes that compress a little (a pattern with noise), so the output is not one long run. */
function mixed(length: number): Uint8Array {
  const out = new Uint8Array(length);
  let seed = 12345;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    out[i] = i % 7 === 0 ? seed >>> 24 : i % 251;
  }
  return out;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Where the zip's list of files starts and how many it names. */
function directory(zip: Uint8Array): { at: number; count: number } {
  const v = view(zip);
  let end = zip.length - 22;
  while (v.getUint32(end, true) !== 0x06054b50) end--;
  return { at: v.getUint32(end + 16, true), count: v.getUint16(end + 10, true) };
}

/** The same zip with another unpacked size written for each file in its list. */
function declaring(zip: Uint8Array, size: (real: number, index: number, stored: boolean) => number): Uint8Array {
  const out = zip.slice();
  const v = view(out);
  let { at } = directory(out);
  const { count } = directory(out);
  for (let i = 0; i < count; i++) {
    v.setUint32(at + 24, size(v.getUint32(at + 24, true), i, v.getUint16(at + 10, true) === 0), true);
    at += 46 + v.getUint16(at + 28, true) + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}

describe('inflating with a ceiling', () => {
  it('gives the same bytes as the plain inflate, at every size around its step', () => {
    for (const length of [1, 100, 65_535, 65_536, 65_537, 200_000, 1_000_000]) {
      const data = mixed(length);
      expect(inflateCapped(zlibSync(data), 'zlib', length), `zlib ${length}`).toEqual(data);
      expect(inflateCapped(deflateSync(data), 'raw', length), `raw ${length}`).toEqual(data);
    }
    expect(inflateCapped(zlibSync(new Uint8Array(0)), 'zlib', 10)).toEqual(new Uint8Array(0));
  });

  it('stops a small input that unpacks to more than allowed', () => {
    const zeros = zlibSync(new Uint8Array(8_000_000)); // about 8 kB packed
    expect(zeros.length).toBeLessThan(20_000);
    expect(() => inflateCapped(zeros, 'zlib', 1_000_000)).toThrow(UnpacksTooLargeError);
    expect(() => inflateCapped(zeros, 'zlib', 7_999_999)).toThrow(/more than 8 MB/);
    expect(inflateCapped(zeros, 'zlib', 8_000_000).length).toBe(8_000_000);
    expect(() => inflateCapped(deflateSync(new Uint8Array(8_000_000)), 'raw', 1_000_000)).toThrow(UnpacksTooLargeError);
  });

  it('still says damaged data is damaged, not too large', () => {
    const packed = zlibSync(mixed(300_000));
    for (const bad of [packed.subarray(0, packed.length >> 1), strToU8('not compressed at all')]) {
      let caught: unknown;
      try {
        inflateCapped(bad, 'zlib', 1_000_000);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(UnpacksTooLargeError);
    }
  });
});

describe('a zip that is not honest about its sizes', () => {
  const files = { 'a.txt': mixed(300_000), 'b.txt': new Uint8Array(2_000_000), 'c.txt': strToU8('short') };
  const zip = zipSync(files);

  it('is read as before when it is honest', async () => {
    const read = await readZipNative(zip);
    expect(read).not.toBeNull();
    expect(Object.keys(read!).sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(read!['a.txt']).toEqual(files['a.txt']);
    expect(read!['b.txt']!.length).toBe(2_000_000);
  });

  it('is not unpacked past the size it declares, nor accepted when it declares more than it holds', async () => {
    expect(await readZipNative(declaring(zip, (real, i) => (i === 1 ? 1000 : real)))).toBeNull();
    expect(await readZipNative(declaring(zip, (real, i) => (i === 1 ? real + 1 : real)))).toBeNull();
  });

  it('is turned away when its files together declare more than the limit', async () => {
    // Three files that each claim nearly 4 GB: nothing of that is set aside or unpacked.
    const huge = declaring(zip, () => 0xfffffff0);
    expect(3 * 0xfffffff0).toBeGreaterThan(MAX_ZIP_UNPACKED_BYTES);
    expect(await readZipNative(huge)).toBeNull();
  });
});

describe('a project file that declares more than the limit', () => {
  it('is refused with the reason, by both ways of opening', async () => {
    const ws = {
      ...createEmptyWorkspace(),
      name: 'Made-up study',
      assets: [{ id: 'a1', name: 'Blot.png', mimeType: 'image/png', data: 'iVBORw0KGgo=', byteLength: 8 }],
    };
    const project = packWorkspace(ws);
    expect(directory(project).count).toBeGreaterThanOrEqual(2);
    expect(readProjectBytes(project).workspace.name).toBe('Made-up study');
    const opened = await safeReadProjectBytesAsync(project);
    expect(opened.success && opened.data.name).toBe('Made-up study');

    // The same file, its list claiming nearly 4 GB for each part that is kept as it is (not
    // deflated; a deflated part that claims more than deflate can give is already turned away
    // as "invalid zip data"). With the project's own text that is more than 4 GB.
    let stored = 0;
    const huge = declaring(project, (real, _i, isStored) => {
      if (isStored) stored++;
      return isStored ? 0xfffffff0 : real;
    });
    expect(stored).toBeGreaterThanOrEqual(1);
    expect(() => readProjectBytes(huge)).toThrow(/unpacks to more than 4 GB/);
    expect(() => readProjectBytes(declaring(project, () => 0xfffffff0))).toThrow(/Not a readable Panelwise package/);
    for (const result of [safeReadProjectBytes(huge), await safeReadProjectBytesAsync(huge)]) {
      expect(result.success).toBe(false);
      expect(!result.success && result.error.message).toMatch(/unpacks to more than 4 GB/);
    }
  });
});
