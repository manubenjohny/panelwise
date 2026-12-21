/**
 * Stacks for frame strips: multi-frame TIFFs (time-lapse, calcium-imaging movies, z-stacks;
 * ImageJ hyperstacks, OME-TIFF, plain multi-page TIFFs) read one frame at a time at their own
 * bit depth, the frame interval read from the file's metadata, and frames drawn in a strip's
 * colours with one linear display range.
 */
import { frameStripPalette, type FrameStripLut, type FrameStripTimeUnit, maxOfAll, minOfAll } from '@sigcurve/stat-core';
import { autoChannelRange, maxProjection, type ChannelSamples } from './channels.js';
import { decodeTiffChannels, readTiffMetadata, type TiffMetadata } from './tiff.js';

export interface StackInfo {
  width: number;
  height: number;
  /** Frames along the stack's frame axis. */
  frames: number;
  /** What the frames are: time points, z-slices, or the pages of a plain multi-page TIFF. */
  axis: 'time' | 'z' | 'pages';
  channels: number;
  channelNames: string[];
  bitDepth: 8 | 16;
  /** z-slices combined by maximum projection at each time point (a time-lapse of z-stacks). */
  zSlices: number;
  /** Time between frames, from the file. */
  frameInterval?: number;
  timeUnit?: FrameStripTimeUnit;
  /** z step in µm, from the file. */
  zStepUm?: number;
  umPerPixel?: number;
  /** 32-bit or floating-point samples (stored as 16-bit with one range for all chosen frames). */
  wide: boolean;
  pages: number;
  /** Page of (channel c, slice z, frame t), all from 0: c·strideC + z·strideZ + t·strideT. */
  strideC: number;
  strideZ: number;
  strideT: number;
  /** Channels are the samples of each page (RGB), not separate pages. */
  samplesAsChannels: boolean;
  notes: string[];
}

const TIME_UNITS: Record<string, { unit: FrameStripTimeUnit; factor: number }> = {
  s: { unit: 's', factor: 1 },
  sec: { unit: 's', factor: 1 },
  secs: { unit: 's', factor: 1 },
  second: { unit: 's', factor: 1 },
  seconds: { unit: 's', factor: 1 },
  ms: { unit: 'ms', factor: 1 },
  msec: { unit: 'ms', factor: 1 },
  millisecond: { unit: 'ms', factor: 1 },
  milliseconds: { unit: 'ms', factor: 1 },
  us: { unit: 'ms', factor: 0.001 },
  'µs': { unit: 'ms', factor: 0.001 },
  'μs': { unit: 'ms', factor: 0.001 },
  usec: { unit: 'ms', factor: 0.001 },
  min: { unit: 'min', factor: 1 },
  mins: { unit: 'min', factor: 1 },
  minute: { unit: 'min', factor: 1 },
  minutes: { unit: 'min', factor: 1 },
  h: { unit: 'min', factor: 60 },
  hr: { unit: 'min', factor: 60 },
  hour: { unit: 'min', factor: 60 },
  hours: { unit: 'min', factor: 60 },
};

const LENGTH_TO_UM: Record<string, number> = { micron: 1, microns: 1, um: 1, 'µm': 1, 'μm': 1, nm: 0.001, mm: 1000 };

/**
 * Frame interval (and z step) from a TIFF's metadata: ImageJ `finterval` / `fps` with `tunit`,
 * or OME `TimeIncrement` with its unit. Empty when the file does not say.
 */
export function frameIntervalFromMetadata(meta: Pick<TiffMetadata, 'description' | 'imagej' | 'ome'>): {
  frameInterval?: number;
  timeUnit?: FrameStripTimeUnit;
  zStepUm?: number;
} {
  const desc = meta.description ?? '';
  const out: { frameInterval?: number; timeUnit?: FrameStripTimeUnit; zStepUm?: number } = {};
  const time = (value: number, unitName: string | undefined) => {
    const u = TIME_UNITS[(unitName ?? 's').trim().toLowerCase()];
    if (!u || !(value > 0) || !Number.isFinite(value)) return;
    out.frameInterval = Number((value * u.factor).toPrecision(10));
    out.timeUnit = u.unit;
  };
  if (desc.startsWith('ImageJ=')) {
    const kv = new Map<string, string>();
    for (const line of desc.split('\n')) {
      const i = line.indexOf('=');
      if (i > 0) kv.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
    }
    const num = (k: string) => (kv.has(k) && Number.isFinite(Number(kv.get(k))) ? Number(kv.get(k)) : undefined);
    const finterval = num('finterval');
    const fps = num('fps');
    if (finterval && finterval > 0) time(finterval, kv.get('tunit'));
    else if (fps && fps > 0) time(1 / fps, 's');
    const spacing = num('spacing');
    const f = LENGTH_TO_UM[(kv.get('unit') ?? meta.imagej?.unit ?? '').toLowerCase()];
    if (spacing && spacing > 0 && f) out.zStepUm = spacing * f;
  } else if (/<(?:\w+:)?OME\b/.test(desc)) {
    const pixels = /<(?:\w+:)?Pixels\b[^>]*>/.exec(desc)?.[0] ?? '';
    const attr = (name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(pixels)?.[1];
    const inc = Number(attr('TimeIncrement'));
    if (inc > 0) time(inc, attr('TimeIncrementUnit') ?? 's');
    const dz = Number(attr('PhysicalSizeZ'));
    const f = LENGTH_TO_UM[(attr('PhysicalSizeZUnit') ?? 'µm').toLowerCase()] ?? 1;
    if (dz > 0) out.zStepUm = dz * f;
  }
  return out;
}

/** What a TIFF stack holds: frames, channels, bit depth, calibration and frame interval. */
export function readStackInfo(bytes: Uint8Array): StackInfo {
  const meta = readTiffMetadata(bytes);
  const first = decodeTiffChannels(bytes, { page: 0 });
  const notes: string[] = [];
  const interval = frameIntervalFromMetadata(meta);
  const base = {
    width: first.width,
    height: first.height,
    bitDepth: first.bitDepth,
    wide: Boolean(first.rescaled),
    pages: meta.pages,
    umPerPixel: meta.umPerPixel,
    ...interval,
  };
  if (first.channels.length > 1) {
    // Several samples per page (RGB): the pages are the frames, the samples the channels.
    return {
      ...base,
      frames: meta.pages,
      axis: interval.frameInterval ? 'time' : 'pages',
      channels: first.channels.length,
      channelNames: first.rgb ? ['Red', 'Green', 'Blue'] : first.channels.map((_, i) => `C${i + 1}`),
      zSlices: 1,
      strideC: 0,
      strideZ: 0,
      strideT: 1,
      samplesAsChannels: true,
      notes,
    };
  }
  const ij = meta.imagej;
  const ome = meta.ome;
  let nc = 1;
  let nz = 1;
  let nt = 1;
  let order = 'CZT';
  if (ij) {
    nc = ij.channels ?? 1;
    nz = ij.slices ?? 1;
    nt = ij.frames ?? 1;
  } else if (ome) {
    nc = ome.sizeC ?? 1;
    nz = ome.sizeZ ?? 1;
    nt = ome.sizeT ?? 1;
    order = (ome.dimensionOrder ?? 'XYCZT').toUpperCase().replace(/^XY/, '');
  }
  if (nc * nz * nt > meta.pages || !(nc >= 1 && nz >= 1 && nt >= 1)) {
    nc = 1;
    nz = 1;
    nt = 1;
  }
  const dims: Record<string, number> = { C: nc, Z: nz, T: nt };
  const stride: Record<string, number> = {};
  let s = 1;
  for (const d of order.split('')) {
    if (!(d in dims)) continue;
    stride[d] = s;
    s *= dims[d];
  }
  stride.C ??= 1;
  stride.Z ??= nc;
  stride.T ??= nc * nz;
  const names = Array.from({ length: nc }, (_, c) => {
    const label = ij?.labels?.[c * stride.C]?.trim();
    return ome?.channels[c]?.name || (label && label.length <= 24 && !label.includes('\n') && nc > 1 ? label : `C${c + 1}`);
  });
  if (nc * nz * nt === 1 && meta.pages > 1) {
    // A plain multi-page TIFF: each page is a frame.
    return { ...base, frames: meta.pages, axis: interval.frameInterval ? 'time' : 'pages', channels: 1, channelNames: ['C1'], zSlices: 1, strideC: 0, strideZ: 0, strideT: 1, samplesAsChannels: false, notes };
  }
  if (nt > 1) {
    if (nz > 1) notes.push(`Each time point is the maximum projection of its ${nz} z-slices`);
    return { ...base, frames: nt, axis: 'time', channels: nc, channelNames: names, zSlices: nz, strideC: stride.C, strideZ: stride.Z, strideT: stride.T, samplesAsChannels: false, notes };
  }
  // No time axis: the z-slices are the frames (a movie saved as "slices" with a frame interval is a time-lapse).
  return {
    ...base,
    frames: nz,
    axis: nz > 1 && !interval.frameInterval ? 'z' : nz > 1 ? 'time' : 'pages',
    channels: nc,
    channelNames: names,
    zSlices: 1,
    strideC: stride.C,
    strideZ: 0,
    strideT: stride.Z,
    samplesAsChannels: false,
    notes,
  };
}

export interface StackFrames {
  width: number;
  height: number;
  bitDepth: 8 | 16;
  /** One array per frame asked for, in the order asked. */
  frames: ChannelSamples[];
  /** For 32-bit / floating-point stacks: the values mapped onto 0–65535, one range for all frames. */
  rescaled?: { min: number; max: number };
}

/** Raw samples of one page and channel, with the value range of wide (32-bit / float) data. */
function pagePlane(bytes: Uint8Array, page: number, channel: number, samplesAsChannels: boolean): { data: ChannelSamples; rescaled?: { min: number; max: number } } {
  const p = decodeTiffChannels(bytes, { page });
  const data = p.channels[samplesAsChannels ? Math.min(channel, p.channels.length - 1) : 0];
  if (!data) throw new Error(`TIFF: page ${page + 1} has no data`);
  return { data, rescaled: p.rescaled };
}

/**
 * Frames of a stack (counted from 1) for one channel (from 1), at their own bit depth. Wide data
 * (32-bit, floating point) is mapped onto 16 bits with one range shared by every frame asked for,
 * so the frames stay comparable.
 */
export function readStackFrames(bytes: Uint8Array, info: StackInfo, frameNumbers: readonly number[], channel = 1): StackFrames {
  const c = Math.max(0, Math.min(info.channels - 1, Math.round(channel) - 1));
  const planes: Array<{ data: ChannelSamples; rescaled?: { min: number; max: number } }> = [];
  for (const f of frameNumbers) {
    if (!(Number.isInteger(f) && f >= 1 && f <= info.frames)) throw new Error(`Frame ${f} is not in the stack (1–${info.frames})`);
    const t = f - 1;
    if (info.samplesAsChannels) {
      planes.push(pagePlane(bytes, t, c, true));
      continue;
    }
    const zs = info.zSlices > 1 ? Array.from({ length: info.zSlices }, (_, z) => z) : [0];
    const parts = zs.map((z) => pagePlane(bytes, c * info.strideC + z * info.strideZ + t * info.strideT, 0, false));
    if (parts.length === 1) planes.push(parts[0]!);
    else if (parts.some((p) => p.rescaled)) {
      // Wide z-slices: bring them to one range first, then project.
      const lo = minOfAll(parts.map((p) => p.rescaled?.min ?? 0));
      const hi = maxOfAll(parts.map((p) => p.rescaled?.max ?? 0));
      planes.push({ data: maxProjection(parts.map((p) => remap16(p.data, p.rescaled, lo, hi))), rescaled: { min: lo, max: hi } });
    } else planes.push({ data: maxProjection(parts.map((p) => p.data)) });
  }
  const wide = planes.some((p) => p.rescaled);
  if (!wide) return { width: info.width, height: info.height, bitDepth: info.bitDepth, frames: planes.map((p) => p.data) };
  const lo = minOfAll(planes.map((p) => p.rescaled?.min ?? 0));
  const hi = maxOfAll(planes.map((p) => p.rescaled?.max ?? 0));
  return {
    width: info.width,
    height: info.height,
    bitDepth: 16,
    frames: planes.map((p) => remap16(p.data, p.rescaled, lo, hi)),
    rescaled: { min: lo, max: hi },
  };
}

/** 16-bit values that stood for [from.min, from.max], re-expressed on [lo, hi]. */
function remap16(data: ChannelSamples, from: { min: number; max: number } | undefined, lo: number, hi: number): Uint16Array {
  const out = new Uint16Array(data.length);
  const a = from?.min ?? 0;
  const span = (from?.max ?? 0) - a;
  const range = hi - lo;
  for (let i = 0; i < data.length; i++) {
    const v = a + (span > 0 ? (data[i]! / 65535) * span : 0);
    out[i] = range > 0 ? Math.max(0, Math.min(65535, Math.round(((v - lo) / range) * 65535))) : 0;
  }
  return out;
}

/** One display range for all the frames (ImageJ-style Auto over their pixels together). */
export function autoStackRange(frames: readonly ChannelSamples[], saturatedPct = 0.35): { min: number; max: number } {
  if (frames.length === 0) return { min: 0, max: 255 };
  const sixteen = frames.some((f) => f instanceof Uint16Array);
  const total = frames.reduce((s, f) => s + f.length, 0);
  const all = sixteen ? new Uint16Array(total) : new Uint8Array(total);
  let o = 0;
  for (const f of frames) {
    all.set(f, o);
    o += f.length;
  }
  return autoChannelRange(all, saturatedPct);
}

/** A frame drawn in a strip's colours: linear from `min` (darkest colour) to `max` (brightest), clipped. */
export function frameStripRgba(width: number, height: number, data: ChannelSamples, min: number, max: number, lut: FrameStripLut | undefined): Uint8Array {
  const size = data instanceof Uint16Array ? 65536 : 256;
  const level = new Uint8Array(size);
  const span = max - min;
  for (let v = 0; v < size; v++) {
    const t = span > 0 ? (v - min) / span : v > min ? 1 : 0;
    level[v] = t <= 0 ? 0 : t >= 1 ? 255 : Math.round(t * 255);
  }
  const palette = frameStripPalette(lut);
  const n = width * height;
  const out = new Uint8Array(n * 4);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const k = level[data[i]!]! * 3;
    out[o] = palette[k]!;
    out[o + 1] = palette[k + 1]!;
    out[o + 2] = palette[k + 2]!;
    out[o + 3] = 255;
  }
  return out;
}
