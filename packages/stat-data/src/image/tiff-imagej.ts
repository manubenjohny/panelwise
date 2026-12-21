/**
 * Write fluorescence channels as an ImageJ hyperstack TIFF (uncompressed, little-endian, one
 * page per channel) with each channel's colour (LUT), display range, name and the pixel size,
 * so the picture opens in ImageJ / Fiji as a composite looking the same as in the figure.
 */
import type { ChannelSamples } from './channels.js';

export interface ImageJChannelOut {
  data: ChannelSamples;
  name: string;
  /** `#RRGGBB` */
  color: string;
  min: number;
  max: number;
}

export interface ImageJTiffOptions {
  width: number;
  height: number;
  bitDepth: 8 | 16;
  channels: ImageJChannelOut[];
  /** Pixel size in µm; omitted when not calibrated. */
  umPerPixel?: number;
}

function hex(c: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const h = m ? m[1] : 'FFFFFF';
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function rational(v: number): [number, number] {
  // Pixels per micron as a fraction with a large denominator.
  const den = 1_000_000;
  return [Math.max(1, Math.round(v * den)), den];
}

export function encodeImageJTiff(opts: ImageJTiffOptions): Uint8Array {
  const { width, height, bitDepth, channels } = opts;
  const n = channels.length;
  if (n === 0) throw new Error('No channels to write');
  const bps = bitDepth;
  const planeBytes = width * height * (bps / 8);

  // ImageJ description and metadata.
  const lines = [`ImageJ=1.54f`, `images=${n}`, `channels=${n}`];
  if (n > 1) lines.push('hyperstack=true', 'mode=composite');
  if (opts.umPerPixel && opts.umPerPixel > 0) lines.push('unit=micron');
  lines.push(`min=${channels[0].min}`, `max=${channels[0].max}`, '');
  const description = new TextEncoder().encode(lines.join('\n') + '\0');

  // IJMetadata: "IJIJ" header, then type/count pairs, then the items.
  const items: Uint8Array[] = [];
  const types: Array<[number, number]> = [];
  {
    const r = new Uint8Array(16 * n);
    const dv = new DataView(r.buffer);
    channels.forEach((c, i) => {
      dv.setFloat64(i * 16, c.min, true);
      dv.setFloat64(i * 16 + 8, c.max, true);
    });
    types.push([0x72616e67, 1]); // 'rang'
    items.push(r);
  }
  types.push([0x6c757473, n]); // 'luts'
  for (const c of channels) {
    const [R, G, B] = hex(c.color);
    const lut = new Uint8Array(768);
    for (let v = 0; v < 256; v++) {
      lut[v] = Math.round((v * R) / 255);
      lut[256 + v] = Math.round((v * G) / 255);
      lut[512 + v] = Math.round((v * B) / 255);
    }
    items.push(lut);
  }
  types.push([0x6c61626c, n]); // 'labl'
  for (const c of channels) {
    const name = c.name || 'Channel';
    const b = new Uint8Array(name.length * 2);
    const dv = new DataView(b.buffer);
    for (let i = 0; i < name.length; i++) dv.setUint16(i * 2, name.charCodeAt(i), true);
    items.push(b);
  }
  const header = new Uint8Array(4 + types.length * 8);
  {
    const dv = new DataView(header.buffer);
    dv.setUint32(0, 0x494a494a, true); // 'IJIJ'
    types.forEach(([t, count], i) => {
      dv.setUint32(4 + i * 8, t, true);
      dv.setUint32(8 + i * 8, count, true);
    });
  }
  const metaCounts = [header.length, ...items.map((i) => i.length)];
  const metaData = new Uint8Array(metaCounts.reduce((s, v) => s + v, 0));
  {
    let o = 0;
    for (const part of [header, ...items]) {
      metaData.set(part, o);
      o += part.length;
    }
  }

  // Layout: header (8) | description | ijmeta counts | ijmeta data | resolution rationals | IFDs | pixel data.
  const calibrated = Boolean(opts.umPerPixel && opts.umPerPixel > 0);
  const laterEntries = 11;
  const firstEntries = laterEntries + 3 + (calibrated ? 3 : 0); // + description, 2 IJ tags, resolution
  const ifdSize = (entries: number) => 2 + entries * 12 + 4;
  let off = 8;
  const descOff = off;
  off += description.length + (description.length & 1);
  const countsOff = off;
  off += metaCounts.length * 4;
  const metaOff = off;
  off += metaData.length + (metaData.length & 1);
  const resOff = off;
  if (calibrated) off += 16;
  const ifdOffs: number[] = [];
  for (let i = 0; i < n; i++) {
    ifdOffs.push(off);
    off += ifdSize(i === 0 ? firstEntries : laterEntries);
  }
  const dataOffs: number[] = [];
  for (let i = 0; i < n; i++) {
    dataOffs.push(off);
    off += planeBytes;
  }
  const out = new Uint8Array(off);
  const dv = new DataView(out.buffer);
  out[0] = 0x49;
  out[1] = 0x49;
  dv.setUint16(2, 42, true);
  dv.setUint32(4, ifdOffs[0], true);
  out.set(description, descOff);
  metaCounts.forEach((c, i) => dv.setUint32(countsOff + i * 4, c, true));
  out.set(metaData, metaOff);
  if (calibrated) {
    const [num, den] = rational(1 / opts.umPerPixel!);
    dv.setUint32(resOff, num, true);
    dv.setUint32(resOff + 4, den, true);
    dv.setUint32(resOff + 8, num, true);
    dv.setUint32(resOff + 12, den, true);
  }

  for (let i = 0; i < n; i++) {
    const entries: Array<[number, number, number, number]> = [
      [254, 4, 1, 0], // NewSubfileType
      [256, 4, 1, width],
      [257, 4, 1, height],
      [258, 3, 1, bps],
      [259, 3, 1, 1], // no compression
      [262, 3, 1, 1], // BlackIsZero
    ];
    if (i === 0) entries.push([270, 2, description.length, descOff]);
    entries.push([273, 4, 1, dataOffs[i]], [277, 3, 1, 1], [278, 4, 1, height], [279, 4, 1, planeBytes]);
    if (i === 0 && calibrated) entries.push([282, 5, 1, resOff], [283, 5, 1, resOff + 8], [296, 3, 1, 1]);
    entries.push([284, 3, 1, 1]); // PlanarConfiguration
    if (i === 0) entries.push([50838, 4, metaCounts.length, countsOff], [50839, 1, metaData.length, metaOff]);
    entries.sort((a, b) => a[0] - b[0]);
    const base = ifdOffs[i];
    dv.setUint16(base, entries.length, true);
    entries.forEach(([tag, type, count, value], k) => {
      const e = base + 2 + k * 12;
      dv.setUint16(e, tag, true);
      dv.setUint16(e + 2, type, true);
      dv.setUint32(e + 4, count, true);
      if (type === 3 && count === 1) dv.setUint16(e + 8, value, true);
      else dv.setUint32(e + 8, value, true);
    });
    dv.setUint32(base + 2 + entries.length * 12, i + 1 < n ? ifdOffs[i + 1] : 0, true);
    const d = channels[i].data;
    if (bps === 16) for (let p = 0; p < width * height; p++) dv.setUint16(dataOffs[i] + p * 2, d[p], true);
    else out.set(d as Uint8Array, dataOffs[i]);
  }
  return out;
}
