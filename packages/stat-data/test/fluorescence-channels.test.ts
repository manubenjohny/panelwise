import { describe, expect, it } from 'vitest';
import {
  autoChannelRange,
  decodePngSamples,
  decodeTiff,
  decodeTiffChannels,
  encodeGreyPng,
  encodeImageJTiff,
  encodeRgbPng,
  maxProjection,
  mergeChannelsRgba,
  readTiffMetadata,
  simulateColourVision,
  singleChannelRgba,
} from '../src/image/index.js';

function ramp16(w: number, h: number, scale = 16): Uint16Array {
  const d = new Uint16Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = (i * scale) % 65536;
  return d;
}

describe('fluorescence channel storage', () => {
  it('keeps 16-bit values exactly through a greyscale PNG', () => {
    const data = ramp16(37, 23, 97);
    const png = encodeGreyPng({ width: 37, height: 23, data, bitDepth: 16 });
    const back = decodePngSamples(png);
    expect(back.bitDepth).toBe(16);
    expect(back.channels).toHaveLength(1);
    expect(Array.from(back.channels[0])).toEqual(Array.from(data));
  });

  it('keeps 8-bit values and reads RGB PNGs as three channels', () => {
    const data = new Uint8Array(20 * 10).map((_, i) => (i * 7) & 255);
    expect(Array.from(decodePngSamples(encodeGreyPng({ width: 20, height: 10, data, bitDepth: 8 })).channels[0])).toEqual(Array.from(data));
    const rgba = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i++) rgba.set([i * 10, 0, 255 - i, 255], i * 4);
    const rgb = decodePngSamples(encodeRgbPng(4, 4, rgba));
    expect(rgb.rgb).toBe(true);
    expect(rgb.channels).toHaveLength(3);
    expect(rgb.channels[0][3]).toBe(30);
    expect(rgb.channels[2][3]).toBe(252);
  });
});

describe('display range and merge', () => {
  it('sets the range like ImageJ Auto (0.35 % saturated)', () => {
    const data = new Uint16Array(10000);
    for (let i = 0; i < data.length; i++) data[i] = 1000 + (i % 1000);
    data[0] = 0;
    data[1] = 60000; // outliers do not set the range
    const r = autoChannelRange(data);
    expect(r.min).toBeGreaterThanOrEqual(1000);
    expect(r.min).toBeLessThan(1010);
    expect(r.max).toBeLessThanOrEqual(1999);
    expect(r.max).toBeGreaterThan(1990);
  });

  it('adds channels linearly in their colours and clips at full brightness', () => {
    const a = new Uint16Array([0, 100, 200, 400]);
    const b = new Uint16Array([400, 200, 100, 0]);
    const rgba = mergeChannelsRgba(4, 1, [
      { data: a, color: '#00FF00', min: 0, max: 200 },
      { data: b, color: '#FF00FF', min: 0, max: 400 },
    ]);
    // pixel 0: green 0, magenta full
    expect(Array.from(rgba.slice(0, 4))).toEqual([255, 0, 255, 255]);
    // pixel 1: green half (100/200), magenta half (200/400)
    expect(Array.from(rgba.slice(4, 8))).toEqual([128, 128, 128, 255]);
    // pixel 3: green clipped at 255
    expect(Array.from(rgba.slice(12, 16))).toEqual([0, 255, 0, 255]);
    const grey = singleChannelRgba(4, 1, { data: a, color: '#00FF00', min: 0, max: 200 }, 'grey');
    expect(Array.from(grey.slice(4, 8))).toEqual([128, 128, 128, 255]);
    const inv = singleChannelRgba(4, 1, { data: a, color: '#00FF00', min: 0, max: 200 }, 'inverted');
    expect(inv[0]).toBe(255);
    expect(inv[8]).toBe(0);
  });

  it('projects a z-stack and checks colour vision', () => {
    expect(Array.from(maxProjection([new Uint16Array([1, 9, 3]), new Uint16Array([5, 2, 3])]))).toEqual([5, 9, 3]);
    // Red and green look alike to a deuteranope; green and magenta do not.
    const px = (r: number, g: number, b: number) => new Uint8Array([r, g, b, 255]);
    const red = simulateColourVision(px(255, 0, 0), 'deuteranopia');
    const green = simulateColourVision(px(0, 255, 0), 'deuteranopia');
    const magenta = simulateColourVision(px(255, 0, 255), 'deuteranopia');
    const dist = (p: Uint8Array, q: Uint8Array) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    expect(dist(green, magenta)).toBeGreaterThan(dist(red, green) * 1.5);
  });
});

describe('ImageJ TIFF', () => {
  it('writes a composite hyperstack that reads back with colours, ranges, names and pixel size', () => {
    const w = 16;
    const h = 8;
    const dapi = ramp16(w, h, 31);
    const gfp = ramp16(w, h, 53);
    const tif = encodeImageJTiff({
      width: w,
      height: h,
      bitDepth: 16,
      umPerPixel: 0.325,
      channels: [
        { data: dapi, name: 'DAPI', color: '#0000FF', min: 100, max: 3000 },
        { data: gfp, name: 'GFP', color: '#00FF00', min: 50, max: 4000 },
      ],
    });
    const meta = readTiffMetadata(tif);
    expect(meta.pages).toBe(2);
    expect(meta.imagej?.channels).toBe(2);
    expect(meta.imagej?.unit).toBe('micron');
    expect(meta.umPerPixel).toBeCloseTo(0.325, 6);
    expect(meta.imagej?.ranges).toEqual([
      [100, 3000],
      [50, 4000],
    ]);
    expect(meta.imagej?.labels).toEqual(['DAPI', 'GFP']);
    const lut = meta.imagej!.luts![1];
    expect([lut[255], lut[511], lut[767]]).toEqual([0, 255, 0]);
    const c0 = decodeTiffChannels(tif, { page: 0 });
    const c1 = decodeTiffChannels(tif, { page: 1 });
    expect(c0.bitDepth).toBe(16);
    expect(Array.from(c0.channels[0])).toEqual(Array.from(dapi));
    expect(Array.from(c1.channels[0])).toEqual(Array.from(gfp));
    // Ordinary decoding still works (8-bit display of the first page).
    expect(decodeTiff(tif).width).toBe(w);
  });

  it('reads OME-XML channel names, colours and pixel size', () => {
    const ome =
      '<?xml version="1.0"?><OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06"><Image ID="Image:0"><Pixels DimensionOrder="XYCZT" ' +
      'PhysicalSizeX="650" PhysicalSizeXUnit="nm" SizeC="2" SizeT="1" SizeX="4" SizeY="2" SizeZ="1" Type="uint16">' +
      '<Channel ID="Channel:0:0" Name="mCherry" Color="-16776961"/><Channel ID="Channel:0:1" Name="GCaMP" Color="16711935"/></Pixels></Image></OME>';
    // Build a 2-page TIFF and swap its description for the OME-XML.
    const base = encodeImageJTiff({
      width: 4,
      height: 2,
      bitDepth: 16,
      channels: [
        { data: new Uint16Array(8), name: 'a', color: '#FF0000', min: 0, max: 1 },
        { data: new Uint16Array(8), name: 'b', color: '#00FF00', min: 0, max: 1 },
      ],
    });
    const descBytes = new TextEncoder().encode(ome + '\0');
    const out = new Uint8Array(base.length + descBytes.length + 1);
    out.set(base);
    out.set(descBytes, base.length);
    const dv = new DataView(out.buffer);
    // Find tag 270 in the first IFD and point it at the OME-XML.
    const ifd = dv.getUint32(4, true);
    const nEntries = dv.getUint16(ifd, true);
    for (let k = 0; k < nEntries; k++) {
      const e = ifd + 2 + k * 12;
      if (dv.getUint16(e, true) === 270) {
        dv.setUint32(e + 4, descBytes.length, true);
        dv.setUint32(e + 8, base.length, true);
      }
    }
    const meta = readTiffMetadata(out);
    expect(meta.imagej).toBeUndefined();
    expect(meta.ome?.sizeC).toBe(2);
    expect(meta.ome?.dimensionOrder).toBe('XYCZT');
    expect(meta.ome?.channels.map((c) => c.name)).toEqual(['mCherry', 'GCaMP']);
    expect(meta.ome?.channels.map((c) => c.color)).toEqual(['#FF0000', '#00FF00']);
    expect(meta.umPerPixel).toBeCloseTo(0.65, 6);
  });
});
