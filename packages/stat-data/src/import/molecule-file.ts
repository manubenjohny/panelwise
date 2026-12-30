/**
 * A structure file as the user gives it: PDB or mmCIF text, plain or compressed with gzip (`.pdb.gz`, `.cif.gz`,
 * as the Protein Data Bank hands them out). What comes out goes to `readMoleculeFile` of stat-core:
 *
 *     const file = readMoleculeFile(moleculeFileInput(name, bytes));
 *
 * The file's own bytes are what a project keeps, so a compressed file stays compressed there.
 */
import { Gunzip } from 'fflate';
import type { MoleculeFileInput } from '@sigcurve/stat-core';

/** For a file picker. A `.gz` is looked into: whatever it holds is read as a structure. */
export const MOLECULE_FILE_ACCEPT = '.pdb,.ent,.cif,.mmcif,.gz';
/** For messages. */
export const MOLECULE_FILE_TYPES = 'PDB or mmCIF (.pdb, .ent, .cif, .mmcif, also as .gz)';

/** Whether a file name is that of a structure file of a protein or nucleic acid. */
export function isMoleculeFileName(name: string): boolean {
  return /\.(?:pdb|ent|cif|mmcif)(?:\.gz)?$/i.test(name.trim());
}

/** The largest text that is unpacked: more than any structure file that can be read. */
const MAX_UNPACKED = 512 * 1024 * 1024;
const STEP = 1 << 16;

function gunzip(bytes: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const stream = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > MAX_UNPACKED) throw new Error('This file unpacks to more than 512 MB, which is more than can be read');
    if (chunk.length) chunks.push(chunk);
  });
  for (let at = 0; at < bytes.length; at += STEP) stream.push(bytes.subarray(at, Math.min(bytes.length, at + STEP)), at + STEP >= bytes.length);
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/**
 * The text of a structure file and the bytes to keep. Throws an error with a sentence for the user when a
 * compressed file cannot be unpacked; whether the text is a structure is for `readMoleculeFile` to say.
 */
export function moleculeFileInput(name: string, bytes: Uint8Array): MoleculeFileInput {
  if (bytes.length === 0) throw new Error('This file is empty');
  if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) return { name, text: new TextDecoder().decode(bytes), bytes };
  let unpacked: Uint8Array;
  try {
    unpacked = gunzip(bytes);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('This file unpacks')) throw err;
    throw new Error('This compressed file is damaged and cannot be unpacked. Download it again, or unpack it yourself and open the unpacked file');
  }
  if (unpacked.length === 0) throw new Error('This compressed file is empty');
  return { name, text: new TextDecoder().decode(unpacked), bytes };
}
