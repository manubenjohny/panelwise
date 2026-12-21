/**
 * Axon Binary Format (ABF) reader for pCLAMP / Clampex recordings: ABF2 and ABF1.
 *
 * Independent implementation of the documented file layout (the same structures pyABF
 * reads): header, section map, protocol / ADC / DAC / epoch-per-DAC / strings / data
 * sections. No third-party code.
 *
 * - Sweeps, channels, sampling interval, channel names and units, int16 → physical scaling
 *   (instrument scale factor, signal gain, programmable gain, telegraph gain, ADC range and
 *   resolution, offsets); float32 data is read as is.
 * - Gap-free files become one sweep.
 * - ABF2 episodic command waveforms: the epoch table of the stimulating DAC is turned into a
 *   piecewise-linear protocol per sweep (holding for the first 1/64 of the sweep, then the
 *   epochs) and each sweep's step level becomes its per-sweep value (e.g. step voltage).
 *   ABF1 files are read without protocol.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  createTraceSet,
  type TraceProtocol,
  type TraceSet,
  type TraceTimeUnit,
} from '@sigcurve/stat-core';

export interface AbfEpoch {
  index: number;
  type: number;
  typeName: string;
  initLevel: number;
  levelIncrement: number;
  initDuration: number;
  durationIncrement: number;
  pulsePeriod: number;
  pulseWidth: number;
}

export interface AbfChannel {
  name: string;
  unit: string;
  /** One Float32Array per sweep, in physical units. */
  sweeps: Float32Array[];
}

export interface AbfProtocolInfo {
  dacIndex: number;
  dacName: string;
  dacUnit: string;
  holdingLevel: number;
  /** Samples (per channel) before the first epoch: sweep length / 64. */
  preEpochSamples: number;
  epochs: AbfEpoch[];
  /** Per sweep: flattened [sampleIndex, level, …] breakpoints. */
  waveforms: number[][];
  /** Per sweep: level of the stepping epoch (null if no epoch steps). */
  sweepLevels: Array<number | null>;
  returnToHolding: boolean;
}

export interface AbfFile {
  version: 1 | 2;
  versionString: string;
  /** 1 event-driven (variable length), 2 oscilloscope, 3 gap-free, 4 high-speed oscilloscope, 5 episodic. */
  operationMode: number;
  sampleRateHz: number;
  sweepCount: number;
  sweepPointCount: number;
  channels: AbfChannel[];
  protocol: AbfProtocolInfo | null;
  protocolPath?: string;
  creator?: string;
  dataFormat: 'int16' | 'float32';
  warnings: string[];
}

const EPOCH_TYPE_NAMES: Record<number, string> = {
  0: 'off',
  1: 'step',
  2: 'ramp',
  3: 'pulse',
  4: 'triangle',
  5: 'cosine',
  6: 'unused',
  7: 'biphasic',
};

const BLOCK = 512;

class Reader {
  readonly dv: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  check(off: number, size: number): void {
    if (off < 0 || off + size > this.bytes.length) {
      throw new Error(`ABF file is truncated (needed byte ${off + size}, file has ${this.bytes.length})`);
    }
  }
  i16(off: number): number {
    this.check(off, 2);
    return this.dv.getInt16(off, true);
  }
  i8(off: number): number {
    this.check(off, 1);
    return this.dv.getInt8(off);
  }
  u32(off: number): number {
    this.check(off, 4);
    return this.dv.getUint32(off, true);
  }
  i32(off: number): number {
    this.check(off, 4);
    return this.dv.getInt32(off, true);
  }
  f32(off: number): number {
    this.check(off, 4);
    return this.dv.getFloat32(off, true);
  }
  i64(off: number): number {
    this.check(off, 8);
    const lo = this.dv.getUint32(off, true);
    const hi = this.dv.getInt32(off + 4, true);
    return hi * 2 ** 32 + lo;
  }
  ascii(off: number, len: number): string {
    this.check(off, len);
    let s = '';
    for (let i = 0; i < len; i++) {
      const c = this.bytes[off + i]!;
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  }
}

function latin1(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

/** Detect an ABF file from its first bytes. */
export function isAbfFile(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  const sig = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  return sig === 'ABF2' || sig === 'ABF ';
}

interface SectionEntry {
  blockIndex: number;
  bytes: number;
  count: number;
}

function readSection(r: Reader, offset: number): SectionEntry {
  return { blockIndex: r.u32(offset), bytes: r.u32(offset + 4), count: r.i64(offset + 8) };
}

// ABF2 section map offsets (16 bytes each, starting at byte 76).
const SECTION_OFFSETS = {
  protocol: 76,
  adc: 92,
  dac: 108,
  epoch: 124,
  adcPerDac: 140,
  epochPerDac: 156,
  userList: 172,
  statsRegion: 188,
  math: 204,
  strings: 220,
  data: 236,
  tag: 252,
  scope: 268,
  delta: 284,
  voiceTag: 300,
  synchArray: 316,
  annotation: 332,
  stats: 348,
} as const;

/** Indexed strings of the ABF2 strings section (index 0 is empty; names are 1-based). */
export function parseAbfStrings(block: Uint8Array): string[] {
  let end = block.length;
  while (end > 0 && block[end - 1] === 0) end--;
  const text = latin1(block.subarray(0, end));
  const start = text.lastIndexOf('\u0000\u0000');
  const tail = start >= 0 ? text.slice(start) : `\u0000${text}`;
  return tail.split('\u0000').slice(1);
}

function scaleFactorFor(opts: {
  instrumentScale: number;
  signalGain: number;
  programmableGain: number;
  telegraphEnabled: boolean;
  telegraphGain: number;
  adcRange: number;
  adcResolution: number;
}): number {
  let f = 1;
  const safe = (v: number) => (Number.isFinite(v) && v !== 0 ? v : 1);
  f /= safe(opts.instrumentScale);
  f /= safe(opts.signalGain);
  f /= safe(opts.programmableGain);
  if (opts.telegraphEnabled) f /= safe(opts.telegraphGain);
  f *= opts.adcRange;
  f /= safe(opts.adcResolution);
  return f;
}

function deinterleave(
  r: Reader,
  dataStart: number,
  pointCount: number,
  format: 'int16' | 'float32',
  channelCount: number,
  sweepCount: number,
  sweepPointCount: number,
  scale: number[],
  offset: number[],
): Float32Array[][] {
  const out: Float32Array[][] = Array.from({ length: channelCount }, () => []);
  const bytesPer = format === 'int16' ? 2 : 4;
  r.check(dataStart, Math.min(pointCount, sweepCount * sweepPointCount * channelCount) * bytesPer);
  for (let s = 0; s < sweepCount; s++) {
    for (let c = 0; c < channelCount; c++) out[c]!.push(new Float32Array(sweepPointCount));
    const base = s * sweepPointCount * channelCount;
    for (let i = 0; i < sweepPointCount; i++) {
      for (let c = 0; c < channelCount; c++) {
        const k = base + i * channelCount + c;
        if (k >= pointCount) continue;
        const off = dataStart + k * bytesPer;
        const raw = format === 'int16' ? r.dv.getInt16(off, true) : r.dv.getFloat32(off, true);
        out[c]![s]![i] = format === 'int16' ? raw * scale[c]! + offset[c]! : raw;
      }
    }
  }
  return out;
}

function buildProtocol(
  dacIndex: number,
  dacName: string,
  dacUnit: string,
  holding: number,
  epochs: AbfEpoch[],
  sweepCount: number,
  sweepPointCount: number,
  returnToHolding: boolean,
): AbfProtocolInfo {
  const pre = Math.floor(sweepPointCount / 64);
  const waveforms: number[][] = [];
  const sweepLevels: Array<number | null> = [];
  const stepping = epochs.find((e) => e.type !== 0 && e.levelIncrement !== 0) ?? epochs.find((e) => e.type === 1);
  for (let s = 0; s < sweepCount; s++) {
    const pts: number[] = [0, holding, pre, holding];
    let pos = pre;
    let level = holding;
    for (const e of epochs) {
      if (e.type === 0) continue;
      const dur = Math.max(0, e.initDuration + s * e.durationIncrement);
      const lvl = e.initLevel + s * e.levelIncrement;
      if (e.type === 2) {
        // ramp from the previous level
        pts.push(pos + dur, lvl);
      } else if (e.type === 3 && e.pulsePeriod > 0 && e.pulseWidth > 0) {
        const nPulses = Math.min(200, Math.floor(dur / e.pulsePeriod));
        for (let k = 0; k < nPulses; k++) {
          const p0 = pos + k * e.pulsePeriod;
          pts.push(p0, level, p0, lvl, p0 + e.pulseWidth, lvl, p0 + e.pulseWidth, level);
        }
        pts.push(pos + dur, level);
        pos += dur;
        continue;
      } else {
        pts.push(pos, lvl, pos + dur, lvl);
      }
      pos += dur;
      level = lvl;
    }
    const end = Math.max(pos, sweepPointCount - 1);
    if (returnToHolding) pts.push(pos, holding, end, holding);
    else pts.push(end, level);
    waveforms.push(pts);
    sweepLevels.push(stepping ? stepping.initLevel + s * stepping.levelIncrement : null);
  }
  return {
    dacIndex,
    dacName,
    dacUnit,
    holdingLevel: holding,
    preEpochSamples: pre,
    epochs,
    waveforms,
    sweepLevels,
    returnToHolding,
  };
}

function parseAbf2(r: Reader): AbfFile {
  const warnings: string[] = [];
  const vb = [r.bytes[4]!, r.bytes[5]!, r.bytes[6]!, r.bytes[7]!];
  const versionString = `${vb[3]}.${vb[2]}.${vb[1]}.${vb[0]}`;
  const actualEpisodes = r.u32(12);
  const dataFormatCode = r.i16(30);
  const sec = {
    protocol: readSection(r, SECTION_OFFSETS.protocol),
    adc: readSection(r, SECTION_OFFSETS.adc),
    dac: readSection(r, SECTION_OFFSETS.dac),
    epochPerDac: readSection(r, SECTION_OFFSETS.epochPerDac),
    strings: readSection(r, SECTION_OFFSETS.strings),
    data: readSection(r, SECTION_OFFSETS.data),
  };

  // Strings
  let strings: string[] = [];
  if (sec.strings.blockIndex > 0 && sec.strings.bytes > 0) {
    const off = sec.strings.blockIndex * BLOCK;
    r.check(off, sec.strings.bytes);
    strings = parseAbfStrings(r.bytes.subarray(off, off + sec.strings.bytes));
  }
  const str = (i: number): string => (i > 0 && i < strings.length ? strings[i]!.trim() : '');

  // Protocol section
  const p = sec.protocol.blockIndex * BLOCK;
  const operationMode = r.i16(p + 0);
  const sequenceIntervalUs = r.f32(p + 2);
  const samplesPerEpisode = r.i32(p + 22);
  const adcRange = r.f32(p + 110);
  const adcResolution = r.i32(p + 118);

  // ADC channels (in sampling order)
  const channelCount = Math.max(1, sec.adc.count);
  const names: string[] = [];
  const units: string[] = [];
  const scale: number[] = [];
  const offset: number[] = [];
  for (let c = 0; c < channelCount; c++) {
    const a = sec.adc.blockIndex * BLOCK + c * sec.adc.bytes;
    const telegraphEnabled = r.i16(a + 2) !== 0;
    const telegraphGain = r.f32(a + 6);
    const programmableGain = r.f32(a + 28);
    const instrumentScale = r.f32(a + 40);
    const instrumentOffset = r.f32(a + 44);
    const signalGain = r.f32(a + 48);
    const signalOffset = r.f32(a + 52);
    names.push(str(r.i32(a + 74)) || `IN ${r.i16(a + 0)}`);
    units.push(str(r.i32(a + 78)));
    scale.push(
      scaleFactorFor({
        instrumentScale,
        signalGain,
        programmableGain,
        telegraphEnabled,
        telegraphGain,
        adcRange,
        adcResolution,
      }),
    );
    offset.push((Number.isFinite(instrumentOffset) ? instrumentOffset : 0) - (Number.isFinite(signalOffset) ? signalOffset : 0));
  }

  const format: 'int16' | 'float32' = dataFormatCode === 1 ? 'float32' : 'int16';
  const pointCount = sec.data.count;
  const dataStart = sec.data.blockIndex * BLOCK;
  const sampleRateHz = sequenceIntervalUs > 0 ? 1e6 / sequenceIntervalUs : NaN;
  if (!Number.isFinite(sampleRateHz)) throw new Error('ABF file has no valid sampling interval');

  let sweepCount: number;
  let sweepPointCount: number;
  if (operationMode === 3 || actualEpisodes === 0) {
    sweepCount = 1;
    sweepPointCount = Math.floor(pointCount / channelCount);
  } else {
    sweepCount = actualEpisodes;
    sweepPointCount = Math.floor(samplesPerEpisode / channelCount);
    if (operationMode === 1) {
      warnings.push('Event-driven variable-length sweeps are read as fixed-length sweeps.');
    }
    if (sweepCount * sweepPointCount * channelCount > pointCount) {
      sweepCount = Math.max(1, Math.floor(pointCount / (sweepPointCount * channelCount)));
      warnings.push('The data section is shorter than the header says; trailing sweeps were dropped.');
    }
  }

  const data = deinterleave(r, dataStart, pointCount, format, channelCount, sweepCount, sweepPointCount, scale, offset);
  const channels: AbfChannel[] = names.map((name, c) => ({ name, unit: units[c]!, sweeps: data[c]! }));

  // Epochs → protocol (episodic only)
  let protocol: AbfProtocolInfo | null = null;
  if (operationMode === 5 && sec.epochPerDac.count > 0 && sec.epochPerDac.bytes > 0) {
    const byDac = new Map<number, AbfEpoch[]>();
    for (let i = 0; i < sec.epochPerDac.count; i++) {
      const e = sec.epochPerDac.blockIndex * BLOCK + i * sec.epochPerDac.bytes;
      const type = r.i16(e + 4);
      const epoch: AbfEpoch = {
        index: r.i16(e + 0),
        type,
        typeName: EPOCH_TYPE_NAMES[type] ?? `type ${type}`,
        initLevel: r.f32(e + 6),
        levelIncrement: r.f32(e + 10),
        initDuration: r.i32(e + 14),
        durationIncrement: r.i32(e + 18),
        pulsePeriod: r.i32(e + 22),
        pulseWidth: r.i32(e + 26),
      };
      const dac = r.i16(e + 2);
      const list = byDac.get(dac) ?? [];
      list.push(epoch);
      byDac.set(dac, list);
    }
    const dacNums = [...byDac.keys()].sort((a, b) => a - b);
    const dacNum = dacNums.find((d) => byDac.get(d)!.some((e) => e.type !== 0));
    if (dacNum !== undefined) {
      const epochs = byDac.get(dacNum)!.sort((a, b) => a.index - b.index);
      let holding = 0;
      let dacName = `OUT ${dacNum}`;
      let dacUnit = '';
      let returnToHolding = true;
      for (let i = 0; i < sec.dac.count; i++) {
        const d = sec.dac.blockIndex * BLOCK + i * sec.dac.bytes;
        if (r.i16(d + 0) !== dacNum) continue;
        holding = r.f32(d + 12);
        dacName = str(r.i32(d + 24)) || dacName;
        dacUnit = str(r.i32(d + 28));
        returnToHolding = r.i16(d + 44) === 0;
      }
      const valid = epochs.every((e) => e.type >= 0 && e.type <= 7 && e.initDuration >= 0);
      if (valid) {
        protocol = buildProtocol(dacNum, dacName, dacUnit, holding, epochs, sweepCount, sweepPointCount, returnToHolding);
      } else {
        warnings.push('The epoch table could not be read; the protocol was skipped.');
      }
    }
  }

  return {
    version: 2,
    versionString,
    operationMode,
    sampleRateHz,
    sweepCount,
    sweepPointCount,
    channels,
    protocol,
    creator: str(r.u32(60)) || undefined,
    protocolPath: str(r.u32(72)) || undefined,
    dataFormat: format,
    warnings,
  };
}

function parseAbf1(r: Reader): AbfFile {
  const warnings: string[] = [];
  const version = r.f32(4);
  const operationMode = r.i16(8);
  const actualAcqLength = r.i32(10);
  const pointsIgnored = r.i16(14);
  const actualEpisodes = r.i32(16);
  const dataSectionPtr = r.i32(40);
  const dataFormatCode = r.i16(100);
  const channelCount = Math.max(1, r.i16(120));
  const sampleIntervalUs = r.f32(122);
  const samplesPerEpisode = r.i32(138);
  const adcRange = r.f32(244);
  const adcResolution = r.i32(252);
  const format: 'int16' | 'float32' = dataFormatCode === 1 ? 'float32' : 'int16';
  const bytesPer = format === 'int16' ? 2 : 4;
  const sampleRateHz = sampleIntervalUs > 0 ? 1e6 / (sampleIntervalUs * channelCount) : NaN;
  if (!Number.isFinite(sampleRateHz)) throw new Error('ABF file has no valid sampling interval');

  const names: string[] = [];
  const units: string[] = [];
  const scale: number[] = [];
  const offset: number[] = [];
  const hasExtended = r.bytes.length >= 4576 + 64;
  for (let c = 0; c < channelCount; c++) {
    const phys = r.i16(410 + 2 * c); // nADCSamplingSeq
    const pc = phys >= 0 && phys < 16 ? phys : c;
    names.push(r.ascii(442 + 10 * pc, 10) || `IN ${pc}`);
    units.push(r.ascii(602 + 8 * pc, 8));
    scale.push(
      scaleFactorFor({
        instrumentScale: r.f32(922 + 4 * pc),
        signalGain: r.f32(1050 + 4 * pc),
        programmableGain: r.f32(730 + 4 * pc),
        telegraphEnabled: hasExtended ? r.i16(4512 + 2 * pc) !== 0 : false,
        telegraphGain: hasExtended ? r.f32(4576 + 4 * pc) : 1,
        adcRange,
        adcResolution,
      }),
    );
    offset.push(r.f32(986 + 4 * pc) - r.f32(1114 + 4 * pc));
  }

  const dataStart = dataSectionPtr * BLOCK + pointsIgnored * bytesPer;
  const pointCount = actualAcqLength;
  let sweepCount: number;
  let sweepPointCount: number;
  if (operationMode === 3 || actualEpisodes <= 0) {
    sweepCount = 1;
    sweepPointCount = Math.floor(pointCount / channelCount);
  } else {
    sweepCount = actualEpisodes;
    sweepPointCount = Math.floor(samplesPerEpisode / channelCount);
    if (sweepCount * sweepPointCount * channelCount > pointCount) {
      sweepCount = Math.max(1, Math.floor(pointCount / Math.max(1, sweepPointCount * channelCount)));
      warnings.push('The data section is shorter than the header says; trailing sweeps were dropped.');
    }
  }
  const data = deinterleave(r, dataStart, pointCount, format, channelCount, sweepCount, sweepPointCount, scale, offset);
  warnings.push('ABF1 files are read without the stimulus protocol.');
  return {
    version: 1,
    versionString: version.toFixed(2),
    operationMode,
    sampleRateHz,
    sweepCount,
    sweepPointCount,
    channels: names.map((name, c) => ({ name, unit: units[c]!, sweeps: data[c]! })),
    protocol: null,
    dataFormat: format,
    warnings,
  };
}

/** Parse an ABF1 or ABF2 file. */
export function parseAbf(bytes: Uint8Array): AbfFile {
  if (!isAbfFile(bytes)) throw new Error('Not an Axon Binary Format (ABF) file');
  const r = new Reader(bytes);
  const sig = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  return sig === 'ABF2' ? parseAbf2(r) : parseAbf1(r);
}

export interface AbfToTraceSetOptions {
  name?: string;
  fileName?: string;
  group?: string;
  cellId?: string;
  /** Time unit of the trace set. Default: ms for sweeps shorter than 20 s, otherwise s. */
  timeUnit?: TraceTimeUnit;
}

/** Convert a parsed ABF file into a trace set (command channels are tagged as such). */
export function abfToTraceSet(abf: AbfFile, options: AbfToTraceSetOptions = {}): TraceSet {
  const sweepSeconds = abf.sweepPointCount / abf.sampleRateHz;
  const timeUnit: TraceTimeUnit = options.timeUnit ?? (sweepSeconds < 20 ? 'ms' : 's');
  const perSecond = timeUnit === 'ms' ? 1e3 : timeUnit === 'us' ? 1e6 : 1;
  const dt = perSecond / abf.sampleRateHz;
  const baseName = options.name ?? (options.fileName ? options.fileName.replace(/\.abf$/i, '') : 'ABF recording');
  const proto = abf.protocol;
  let protocol: TraceProtocol | undefined;
  let sweepValues: Array<number | null> | undefined;
  let sweepValueName: string | undefined;
  if (proto) {
    protocol = {
      name: proto.dacName,
      unit: proto.dacUnit,
      waveforms: proto.waveforms.map((w) => w.map((v, i) => (i % 2 === 0 ? v * dt : v))),
      source: 'abf_epochs',
    };
    if (proto.sweepLevels.some((v) => v !== null) && new Set(proto.sweepLevels).size > 1) {
      sweepValues = proto.sweepLevels;
      const u = proto.dacUnit.toLowerCase();
      sweepValueName = u.endsWith('v') ? 'Step voltage' : u.endsWith('a') ? 'Step current' : 'Step level';
    }
  }
  const isCommandName = (n: string, unit: string, idx: number) =>
    idx > 0 && proto !== null && unit === proto.dacUnit && /cmd|command|vm_?prime|10vm/i.test(n);
  const set = createTraceSet({
    name: baseName,
    modality: 'ephys',
    samplingInterval: dt,
    timeUnit,
    channels: abf.channels.map((c, i) => ({
      name: c.name,
      unit: c.unit,
      role: isCommandName(c.name, c.unit, i) ? 'command' : 'signal',
      sweeps: c.sweeps,
    })),
    sweepValues: sweepValues ?? undefined,
    sweepValueName,
    sweepValueUnit: sweepValueName ? proto?.dacUnit : undefined,
    protocol,
    sourceFile: options.fileName,
    group: options.group,
    cellId: options.cellId,
    metadata: {
      format: `ABF ${abf.versionString}`,
      operationMode: abf.operationMode,
      sampleRateHz: abf.sampleRateHz,
      ...(abf.protocolPath ? { protocolPath: abf.protocolPath } : {}),
    },
  });
  return set;
}
