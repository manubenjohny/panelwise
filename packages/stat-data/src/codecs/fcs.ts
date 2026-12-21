/**
 * Flow Cytometry Standard (FCS 2.0, 3.0, 3.1) reader for list-mode data.
 *
 * Independent implementation of the published standard (no third-party code):
 *
 * - HEADER: version and the byte offsets of the TEXT, DATA and ANALYSIS segments. Offsets
 *   above 99,999,999 do not fit the header and are written as 0; they are then read from the
 *   `$BEGINDATA` / `$ENDDATA` (and `$BEGINSTEXT` / `$ENDSTEXT`) keywords.
 * - TEXT: keyword / value pairs separated by the delimiter (the segment's first byte); a doubled
 *   delimiter inside a value stands for the delimiter itself. Keywords are case-insensitive.
 *   A supplemental TEXT segment is read too; the primary TEXT wins where both name a keyword.
 * - DATA (list mode, `$MODE/L/`): `$DATATYPE` F (32-bit float), D (64-bit float) or I
 *   (unsigned integers of 8, 16, 32 or 64 bits per `$PnB`), in the byte order of `$BYTEORD`
 *   (`1,2,3,4` little-endian, `4,3,2,1` big-endian, other permutations byte by byte).
 *   Integers are masked to the bits their range (`$PnR`) needs; log-amplified integers
 *   (`$PnE/f1,f2/` with f1 > 0) are converted to linear values, f2 × 10^(f1 × value / range).
 * - ANALYSIS is ignored. Only the first data set of a file is read (`$NEXTDATA`).
 *
 * Compensation (`$SPILLOVER`) is reported but not applied.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  CYTOMETRY_MAX_EVENTS,
  createCytometrySet,
  cytometrySubsampleIndices,
  type CytometryChannel,
  type CytometrySet,
  type MetadataMap,
} from '@sigcurve/stat-core';

export interface FcsParameter {
  /** `$PnN`. */
  name: string;
  /** `$PnS`. */
  label?: string;
  /** `$PnR`. */
  range?: number;
  /** `$PnB`. */
  bits: number;
  /** `$PnE` (decades, offset). */
  amplification?: [number, number];
}

export interface FcsFile {
  /** e.g. `FCS3.1`. */
  version: string;
  /** Every keyword of the TEXT segment(s), names in upper case. */
  keywords: Record<string, string>;
  parameters: FcsParameter[];
  dataType: 'F' | 'D' | 'I';
  littleEndian: boolean;
  /** Events in the file (`$TOT`, or what the DATA segment holds when that is less). */
  totalEvents: number;
  /** Events read: all of them, or a deterministic random subsample when `maxEvents` was given. */
  eventCount: number;
  /** One array per parameter, `eventCount` linear values each, in acquisition order. */
  columns: Float32Array[];
  /** True when the file holds further data sets after the first (not read). */
  moreDataSets: boolean;
  warnings: string[];
}

export interface ParseFcsOptions {
  /** Read only a deterministic random subsample of this many events (all when the file has fewer). */
  maxEvents?: number;
}

/** True when the bytes start like an FCS file (`FCS` and a version number). */
export function isFcsBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 58 && bytes[0] === 0x46 && bytes[1] === 0x43 && bytes[2] === 0x53 && bytes[3]! >= 0x30 && bytes[3]! <= 0x39;
}

/** File names read as flow cytometry data. */
export function isFcsFileName(name: string): boolean {
  return /\.(fcs|lmd)$/i.test(name);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let s = '';
  for (let i = start; i < Math.min(end, bytes.length); i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

function headerOffset(bytes: Uint8Array, start: number): number {
  const t = ascii(bytes, start, start + 8).trim();
  if (!t) return 0;
  const v = Number.parseInt(t, 10);
  return Number.isFinite(v) && v >= 0 ? v : 0;
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return ascii(bytes, 0, bytes.length);
  }
}

/**
 * Keyword / value pairs of a TEXT segment. The first character is the delimiter unless
 * `delimiter` is given (supplemental TEXT uses the primary delimiter).
 */
export function parseFcsText(segment: string, delimiter?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!segment) return out;
  const delim = delimiter ?? segment[0]!;
  const start = segment[0] === delim ? 1 : 0;
  const parts: string[] = [];
  let cur = '';
  for (let i = start; i < segment.length; i++) {
    const ch = segment[i]!;
    if (ch === delim) {
      if (segment[i + 1] === delim) {
        cur += delim;
        i++;
        continue;
      }
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);
  for (let k = 0; k + 1 < parts.length; k += 2) {
    const key = parts[k]!.trim().toUpperCase();
    if (key && !(key in out)) out[key] = parts[k + 1]!.trim();
  }
  return out;
}

function num(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : undefined;
}

/** Byte order: true little-endian, false big-endian, or a permutation (file byte j → significance). */
function byteOrder(raw: string | undefined, warnings: string[]): { little: boolean; perm?: number[] } {
  const ord = (raw ?? '1,2,3,4')
    .split(',')
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n));
  if (ord.length === 0) {
    warnings.push('The byte order ($BYTEORD) is missing; little-endian was assumed.');
    return { little: true };
  }
  const ascending = ord.every((v, i) => v === i + 1);
  const descending = ord.every((v, i) => v === ord.length - i);
  if (ascending) return { little: true };
  if (descending) return { little: false };
  return { little: true, perm: ord.map((v) => v - 1) };
}

/**
 * Read an FCS file (first data set, list mode).
 * @throws Error when the bytes are not an FCS file or hold data this reader cannot read.
 */
export function parseFcs(bytes: Uint8Array, options: ParseFcsOptions = {}): FcsFile {
  if (!isFcsBytes(bytes)) throw new Error('This is not an FCS file (it does not start with "FCS").');
  const version = ascii(bytes, 0, 6).trim();
  const warnings: string[] = [];
  const textStart = headerOffset(bytes, 10);
  const textEnd = headerOffset(bytes, 18);
  let dataStart = headerOffset(bytes, 26);
  let dataEnd = headerOffset(bytes, 34);
  if (!(textEnd > textStart) || textEnd >= bytes.length) throw new Error('The FCS file has no readable TEXT segment.');

  const textSegment = decodeText(bytes.subarray(textStart, textEnd + 1));
  const delim = textSegment[0]!;
  const kw = parseFcsText(textSegment);
  const sStart = num(kw.$BEGINSTEXT) ?? 0;
  const sEnd = num(kw.$ENDSTEXT) ?? 0;
  if (sEnd > sStart && sEnd < bytes.length) {
    const extra = parseFcsText(decodeText(bytes.subarray(sStart, sEnd + 1)), delim);
    for (const [k, v] of Object.entries(extra)) if (!(k in kw)) kw[k] = v;
  }

  if (dataStart === 0 && dataEnd === 0) {
    dataStart = num(kw.$BEGINDATA) ?? 0;
    dataEnd = num(kw.$ENDDATA) ?? 0;
  }
  const mode = (kw.$MODE ?? 'L').toUpperCase();
  if (mode !== 'L') throw new Error('Only list-mode FCS files can be opened (this file stores histograms).');
  const dataType = (kw.$DATATYPE ?? '').toUpperCase();
  if (dataType === 'A') throw new Error('This FCS file stores its events as text (ASCII), which is not supported.');
  if (dataType !== 'F' && dataType !== 'D' && dataType !== 'I') throw new Error(`Unknown FCS data type "${kw.$DATATYPE ?? ''}".`);
  const nPar = num(kw.$PAR);
  if (!nPar || nPar < 1) throw new Error('The FCS file does not say how many parameters it has ($PAR).');

  const parameters: FcsParameter[] = [];
  const seen = new Map<string, number>();
  for (let p = 1; p <= nPar; p++) {
    let name = (kw[`$P${p}N`] ?? '').trim() || `P${p}`;
    const dup = seen.get(name) ?? 0;
    seen.set(name, dup + 1);
    if (dup > 0) name = `${name} (${dup + 1})`;
    const bitsRaw = (kw[`$P${p}B`] ?? '').trim();
    let bits = Number.parseInt(bitsRaw, 10);
    if (!Number.isFinite(bits) || bitsRaw === '*') bits = dataType === 'D' ? 64 : 32;
    const label = (kw[`$P${p}S`] ?? '').trim();
    const range = num(kw[`$P${p}R`]);
    const ampParts = (kw[`$P${p}E`] ?? '').split(',').map((s) => Number(s.trim()));
    const amplification: [number, number] | undefined =
      ampParts.length === 2 && ampParts.every(Number.isFinite) ? [ampParts[0]!, ampParts[1]!] : undefined;
    parameters.push({ name, bits, ...(label ? { label } : {}), ...(range !== undefined ? { range } : {}), ...(amplification ? { amplification } : {}) });
  }

  for (const par of parameters) {
    if (dataType === 'F' && par.bits !== 32) throw new Error(`Float data must be 32 bits per value (${par.name} has ${par.bits}).`);
    if (dataType === 'D' && par.bits !== 64) throw new Error(`Double data must be 64 bits per value (${par.name} has ${par.bits}).`);
    if (dataType === 'I' && ![8, 16, 32, 64].includes(par.bits)) {
      throw new Error(`Integer values of ${par.bits} bits (${par.name}) are not supported; 8, 16, 32 and 64 are.`);
    }
  }
  const order = byteOrder(kw.$BYTEORD, warnings);
  const offsets: number[] = [];
  let bytesPerEvent = 0;
  for (const par of parameters) {
    offsets.push(bytesPerEvent);
    bytesPerEvent += par.bits / 8;
  }

  const available = dataEnd >= dataStart && dataStart > 0 ? Math.min(dataEnd + 1, bytes.length) - dataStart : 0;
  const fit = bytesPerEvent > 0 ? Math.floor(Math.max(0, available) / bytesPerEvent) : 0;
  const declared = num(kw.$TOT);
  let total = declared !== undefined ? Math.floor(declared) : fit;
  if (total > fit) {
    warnings.push(`The file says it holds ${total.toLocaleString('en-US')} events but its data has room for ${fit.toLocaleString('en-US')}; those were read.`);
    total = fit;
  }
  const next = num(kw.$NEXTDATA) ?? 0;
  const moreDataSets = next > 0;
  if (moreDataSets) warnings.push('The file holds more than one data set; the first was read.');
  if (kw.$SPILLOVER || kw.SPILL || kw.$SPILL || kw.SPILLOVER) warnings.push('The file has a compensation (spillover) matrix; it was not applied.');

  const pick = options.maxEvents !== undefined && options.maxEvents < total ? cytometrySubsampleIndices(total, options.maxEvents) : undefined;
  const count = pick ? pick.length : total;
  const columns = parameters.map(() => new Float32Array(count));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scratch = new DataView(new ArrayBuffer(8));
  const permRead = (pos: number, width: number): DataView => {
    const perm = order.perm!;
    for (let j = 0; j < width; j++) scratch.setUint8(perm.length === width ? perm[j]! : j, bytes[pos + j]!);
    return scratch;
  };

  const masks = parameters.map((par) => {
    if (dataType !== 'I' || !par.range || par.range <= 0) return undefined;
    const need = Math.ceil(Math.log2(par.range));
    return need > 0 && need < par.bits && need <= 52 ? 2 ** need : undefined;
  });
  const logAmp = parameters.map((par) => {
    const a = par.amplification;
    if (!a || !(a[0] > 0)) return undefined;
    if (dataType !== 'I') {
      warnings.push(`${par.name}: log amplification is only meaningful for integer data; it was ignored.`);
      return undefined;
    }
    return { decades: a[0], offset: a[1] > 0 ? a[1] : 1, range: par.range && par.range > 0 ? par.range : 2 ** par.bits };
  });

  for (let e = 0; e < count; e++) {
    const ev = pick ? pick[e]! : e;
    const base = dataStart + ev * bytesPerEvent;
    for (let p = 0; p < parameters.length; p++) {
      const pos = base + offsets[p]!;
      const width = parameters[p]!.bits / 8;
      const view = order.perm ? permRead(pos, width) : dv;
      const at = order.perm ? 0 : pos;
      const le = order.perm ? true : order.little;
      let v: number;
      if (dataType === 'F') v = view.getFloat32(at, le);
      else if (dataType === 'D') v = view.getFloat64(at, le);
      else if (width === 1) v = view.getUint8(at);
      else if (width === 2) v = view.getUint16(at, le);
      else if (width === 4) v = view.getUint32(at, le);
      else v = Number(view.getBigUint64(at, le));
      const m = masks[p];
      if (m !== undefined) v = v % m;
      const amp = logAmp[p];
      if (amp) v = amp.offset * 10 ** ((amp.decades * v) / amp.range);
      columns[p]![e] = v;
    }
  }

  return {
    version,
    keywords: kw,
    parameters,
    dataType,
    littleEndian: order.perm ? true : order.little,
    totalEvents: total,
    eventCount: count,
    columns,
    moreDataSets,
    warnings,
  };
}

const KEPT_KEYWORDS: ReadonlyArray<[string, string]> = [
  ['$CYT', 'Instrument'],
  ['$CYTSN', 'Instrument serial number'],
  ['$DATE', 'Date'],
  ['$BTIM', 'Start time'],
  ['$ETIM', 'End time'],
  ['$SRC', 'Specimen'],
  ['$INST', 'Institution'],
  ['$OP', 'Operator'],
  ['$PROJ', 'Project'],
  ['$FIL', 'File name in the file'],
  ['TUBE NAME', 'Tube'],
  ['EXPERIMENT NAME', 'Experiment'],
];

export interface FcsToCytometrySetOptions {
  /** Most events to keep (default `CYTOMETRY_MAX_EVENTS`). */
  maxEvents?: number;
  id?: string;
  name?: string;
}

/** The events of an FCS file as a project `CytometrySet` (subsampled above `maxEvents`). */
export function fcsToCytometrySet(fcs: FcsFile, fileName: string, options: FcsToCytometrySetOptions = {}): CytometrySet {
  const channels: CytometryChannel[] = fcs.parameters.map((p) => ({
    name: p.name,
    ...(p.label && p.label !== p.name ? { label: p.label } : {}),
    ...(p.range !== undefined ? { range: p.range } : {}),
  }));
  const metadata: MetadataMap = { 'FCS version': fcs.version };
  for (const [key, label] of KEPT_KEYWORDS) {
    const v = fcs.keywords[key];
    if (v) metadata[label] = v;
  }
  if (fcs.keywords.$SPILLOVER || fcs.keywords.SPILL || fcs.keywords.$SPILL || fcs.keywords.SPILLOVER) {
    metadata.Compensation = 'Spillover matrix in the file, not applied';
  }
  if (fcs.moreDataSets) metadata['Data sets'] = 'First of several';
  return createCytometrySet({
    id: options.id,
    name: options.name ?? fileName.replace(/\.(fcs|lmd)$/i, ''),
    fileName,
    channels,
    columns: fcs.columns,
    eventCount: fcs.totalEvents,
    maxEvents: options.maxEvents ?? CYTOMETRY_MAX_EVENTS,
    metadata,
  });
}

/** Read an FCS file straight into a `CytometrySet`, keeping at most `maxEvents` events. */
export function readFcsCytometrySet(bytes: Uint8Array, fileName: string, options: FcsToCytometrySetOptions = {}): { set: CytometrySet; warnings: string[] } {
  const maxEvents = options.maxEvents ?? CYTOMETRY_MAX_EVENTS;
  const fcs = parseFcs(bytes, { maxEvents });
  return { set: fcsToCytometrySet(fcs, fileName, { ...options, maxEvents }), warnings: fcs.warnings };
}
