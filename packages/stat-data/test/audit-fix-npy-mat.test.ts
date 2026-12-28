/**
 * NumPy and MATLAB readers:
 * - `.npy`: an item size the reader has no code for (128-bit floats, odd integer sizes) was read
 *   as something else, giving wrong numbers; a cut-off version 2 header gave a RangeError;
 * - `.mat`: a very long text variable overflowed the call stack and was dropped without a word.
 */
import { describe, expect, it } from 'vitest';
import { isNpyFile, parseNpy, writeNpy } from '../src/codecs/traces/npy.js';
import { parseMat5, writeMat5 } from '../src/codecs/traces/mat5.js';

/** A `.npy` file with any dtype text, format version and raw data bytes. */
function npyOf(descr: string, shape: number[], data: Uint8Array, version: 1 | 2 | 3 = 1): Uint8Array {
  const dict = `{'descr': '${descr}', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }`;
  const prefix = version === 1 ? 10 : 12;
  const pad = (64 - ((prefix + dict.length + 1) % 64)) % 64;
  const header = `${dict}${' '.repeat(pad)}\n`;
  const out = new Uint8Array(prefix + header.length + data.length);
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, version, 0]);
  const dv = new DataView(out.buffer);
  if (version === 1) dv.setUint16(8, header.length, true);
  else dv.setUint32(8, header.length, true);
  for (let i = 0; i < header.length; i++) out[prefix + i] = header.charCodeAt(i);
  out.set(data, prefix + header.length);
  return out;
}

function bytesOf(count: number, size: number, write: (dv: DataView, offset: number, index: number) => void): Uint8Array {
  const out = new Uint8Array(count * size);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < count; i++) write(dv, i * size, i);
  return out;
}

describe('.npy: the item sizes that are read', () => {
  const values = [1.5, -2, 0.25, 1024];

  it('reads float16, float32 and float64', () => {
    // 1.5, -2, 0.25 and 1024 as IEEE half floats.
    const half = [0x3e00, 0xc000, 0x3400, 0x6400];
    expect(Array.from(parseNpy(npyOf('<f2', [4], bytesOf(4, 2, (dv, o, i) => dv.setUint16(o, half[i]!, true)))).data)).toEqual(values);
    expect(Array.from(parseNpy(npyOf('>f2', [4], bytesOf(4, 2, (dv, o, i) => dv.setUint16(o, half[i]!, false)))).data)).toEqual(values);
    expect(Array.from(parseNpy(writeNpy(values, [4], '<f4')).data)).toEqual(values);
    expect(Array.from(parseNpy(writeNpy(values, [2, 2], '<f8')).data)).toEqual(values);
    expect(Array.from(parseNpy(npyOf('>f8', [4], bytesOf(4, 8, (dv, o, i) => dv.setFloat64(o, values[i]!, false)))).data)).toEqual(values);
  });

  it('reads the integer sizes and booleans it has code for', () => {
    expect(Array.from(parseNpy(npyOf('|i1', [3], Uint8Array.from([1, 255, 128]))).data)).toEqual([1, -1, -128]);
    expect(Array.from(parseNpy(npyOf('|u1', [3], Uint8Array.from([1, 255, 128]))).data)).toEqual([1, 255, 128]);
    expect(Array.from(parseNpy(npyOf('<i2', [2], bytesOf(2, 2, (dv, o, i) => dv.setInt16(o, [-300, 300][i]!, true)))).data)).toEqual([-300, 300]);
    expect(Array.from(parseNpy(npyOf('<u4', [2], bytesOf(2, 4, (dv, o, i) => dv.setUint32(o, [7, 4000000000][i]!, true)))).data)).toEqual([7, 4000000000]);
    expect(Array.from(parseNpy(npyOf('<i8', [2], bytesOf(2, 8, (dv, o, i) => dv.setBigInt64(o, [-5n, 9007199254740n][i]!, true)))).data)).toEqual([-5, 9007199254740]);
    expect(Array.from(parseNpy(npyOf('|b1', [3], Uint8Array.from([0, 1, 1]))).data)).toEqual([0, 1, 1]);
    expect(Array.from(parseNpy(npyOf('?', [2], Uint8Array.from([1, 0]))).data)).toEqual([1, 0]);
  });

  it('refuses 128-bit floats and says what to do', () => {
    const file = npyOf('<f16', [2], new Uint8Array(32).fill(0x40));
    expect(isNpyFile(file)).toBe(true);
    expect(() => parseNpy(file)).toThrow(
      'This NumPy file stores 128-bit floats, which cannot be read. Save it as float64 and import again.',
    );
    // 96-bit long doubles (32-bit builds of NumPy) get the same advice.
    expect(() => parseNpy(npyOf('<f12', [2], new Uint8Array(24)))).toThrow(
      'This NumPy file stores 96-bit floats, which cannot be read. Save it as float64 and import again.',
    );
  });

  it('refuses item sizes it has no code for instead of reading them at another size', () => {
    for (const descr of ['<i3', '<u16', '<f1', '<f3', '|b2']) {
      const err = (() => {
        try {
          parseNpy(npyOf(descr, [2], new Uint8Array(64)));
          return null;
        } catch (e) {
          return e as Error;
        }
      })();
      expect(err, descr).toBeInstanceOf(Error);
      expect(err, descr).not.toBeInstanceOf(RangeError);
      expect(err!.message, descr).toBe(`Unsupported .npy dtype "${descr}" (only numeric arrays can be read)`);
    }
  });
});

describe('.npy: files that are cut short', () => {
  const failure = (bytes: Uint8Array): unknown => {
    try {
      parseNpy(bytes);
      return null;
    } catch (e) {
      return e;
    }
  };

  it('gives a clear error for a version 2 file of 10 bytes, not a RangeError', () => {
    const cut = npyOf('<f8', [2], new Uint8Array(16), 2).subarray(0, 10);
    expect(isNpyFile(cut)).toBe(true);
    const err = failure(cut);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(RangeError);
    expect((err as Error).message).toBe('The .npy file is truncated');
    expect((failure(npyOf('<f8', [2], new Uint8Array(16), 3).subarray(0, 11)) as Error).message).toBe('The .npy file is truncated');
  });

  it('gives the same error when the header or the data stops early', () => {
    const whole = npyOf('<f8', [2], new Uint8Array(16), 2);
    expect((failure(whole.subarray(0, 40)) as Error).message).toBe('The .npy file is truncated');
    expect((failure(whole.subarray(0, whole.length - 1)) as Error).message).toBe('The .npy file is truncated');
    const v1 = npyOf('<f4', [3], new Uint8Array(12));
    expect((failure(v1.subarray(0, 30)) as Error).message).toBe('The .npy file is truncated');
  });

  it('still reads whole version 2 and 3 files', () => {
    const data = bytesOf(3, 8, (dv, o, i) => dv.setFloat64(o, [0.5, 1.5, 2.5][i]!, true));
    expect(Array.from(parseNpy(npyOf('<f8', [3], data, 2)).data)).toEqual([0.5, 1.5, 2.5]);
    expect(Array.from(parseNpy(npyOf('<f8', [3], data, 3)).data)).toEqual([0.5, 1.5, 2.5]);
  });
});

describe('.mat: long text variables', () => {
  // 200,000 characters that differ along the text, so a lost or shifted piece would show.
  const long = Array.from({ length: 20_000 }, (_, i) => `ACGT${String(i).padStart(5, '0')};`).join('');

  it('reads a text of 200,000 characters whole', () => {
    expect(long.length).toBe(200_000);
    const file = parseMat5(writeMat5({ before: [1, 2, 3], sequence: long, after: 'short' }));
    expect(Object.keys(file.variables)).toEqual(['before', 'sequence', 'after']);
    const value = file.variables.sequence!;
    expect(value.type).toBe('char');
    expect(value.type === 'char' && value.text === long).toBe(true);
    expect(file.variables.after).toMatchObject({ type: 'char', text: 'short' });
  });

  it('reads it from a compressed file and inside a struct too', () => {
    const file = parseMat5(writeMat5({ run: { label: 'trial 7', notes: long } }, { compress: true }));
    const run = file.variables.run!;
    expect(run.type).toBe('struct');
    const notes = run.type === 'struct' ? run.items[0]!.notes! : undefined;
    expect(notes?.type === 'char' && notes.text === long).toBe(true);
  });

  it('keeps characters outside the basic plane and trailing-zero trimming as before', () => {
    const file = parseMat5(writeMat5({ label: 'µ-opioid Δ9 αβγ', padded: 'abc\0\0' }));
    expect(file.variables.label).toMatchObject({ type: 'char', text: 'µ-opioid Δ9 αβγ' });
    expect(file.variables.padded).toMatchObject({ type: 'char', text: 'abc' });
  });
});
